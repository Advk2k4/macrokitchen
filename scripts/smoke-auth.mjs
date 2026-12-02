// End-to-end check against LOCAL Supabase: OTP sign-in via Mailpit, signup trigger, RLS, household join.
import { createClient } from '@supabase/supabase-js'
const URL = 'http://127.0.0.1:54321'
const KEY = process.env.KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
const MAIL = 'http://127.0.0.1:54324'
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); process.exit(1) } else console.log('ok -', m) }

async function signIn(email) {
  const sb = createClient(URL, KEY, { auth: { persistSession: false } })
  const { error } = await sb.auth.signInWithOtp({ email })
  assert(!error, `otp sent to ${email} ${error?.message ?? ''}`)
  await new Promise(r => setTimeout(r, 800))
  const list = await (await fetch(`${MAIL}/api/v1/search?query=to:${encodeURIComponent(email)}`)).json()
  const msg = await (await fetch(`${MAIL}/api/v1/message/${list.messages[0].ID}`)).json()
  const code = msg.HTML.match(/>\s*(\d{6})\s*</)?.[1]
  assert(code, `code found in email (subject: ${msg.Subject})`)
  const v = await sb.auth.verifyOtp({ email, token: code, type: 'email' })
  assert(!v.error && v.data.session, `verified ${email} ${v.error?.message ?? ''}`)
  return sb
}

const a = await signIn(`aadvik-${Date.now()}@example.test`)
const { data: prof } = await a.from('profiles').select('*').single()
assert(prof?.active_household_id, 'profile created with active household')
const { data: targets } = await a.from('nutrition_targets').select('*')
assert(targets.length === 2, 'two nutrition targets seeded')
const { data: sched } = await a.from('training_schedule').select('*')
assert(sched.length === 7, 'weekly schedule seeded')
const { data: hh } = await a.from('households').select('*').single()
const { data: stores } = await a.from('stores').select('*')
assert(stores.length === 2, 'two default stores')

const b = await signIn(`shreeya-${Date.now()}@example.test`)
const { data: bh } = await b.from('households').select('*')
assert(bh.length === 1 && bh[0].id !== hh.id, 'B cannot see A household before joining')
const { data: bt } = await b.from('nutrition_targets').select('*')
assert(bt.every(t => t.user_id !== prof.user_id), 'B cannot see A targets')

const ins = await a.from('grocery_items').insert({ household_id: hh.id, name: 'Kasuri methi', store: 'indian', category: 'Spices & Masalas' }).select().single()
assert(!ins.error, 'A adds grocery item')
const bad = await b.from('grocery_items').insert({ household_id: hh.id, name: 'hack' })
assert(bad.error, 'B blocked from writing A household before joining')

// M2 recipes: atomic save, versions, household isolation
const { data: thigh } = await a.from('foods').select('id').eq('source_ref', 'chicken-thigh-raw').single()
const recipe = { title: 'Chicken 65', base_servings: 3, effort: 'lazy', equipment: ['air_fryer'], tags: ['meal prep'], steps: [{ text: 'Air fry', timer_sec: 1080 }] }
const saved = await a.rpc('save_recipe', { p_household_id: hh.id, p_recipe: recipe, p_ingredients: [{ food_id: thigh.id, name: 'Chicken thigh', raw_grams: 500 }, { name: 'Curry leaves' }] })
assert(!saved.error && saved.data, `A saves recipe via RPC ${saved.error?.message ?? ''}`)
const { data: ri } = await a.from('recipe_ingredients').select('name, raw_grams, sort').eq('recipe_id', saved.data).order('sort')
assert(ri.length === 2 && Number(ri[0].raw_grams) === 500, 'ingredients saved in order')
const resaved = await a.rpc('save_recipe', { p_household_id: hh.id, p_recipe: { ...recipe, base_servings: 4 }, p_ingredients: [{ food_id: thigh.id, name: 'Chicken thigh', raw_grams: 600 }], p_id: saved.data })
assert(!resaved.error, 'A edits recipe')
const { data: vers } = await a.from('recipe_versions').select('reason').eq('recipe_id', saved.data)
assert(vers.length === 2, 'each save keeps a version')
const { data: ri2 } = await a.from('recipe_ingredients').select('id').eq('recipe_id', saved.data)
assert(ri2.length === 1, 'edit replaces ingredients')
const { data: bRecipes } = await b.from('recipes').select('id')
assert(bRecipes.length === 0, 'B cannot see A recipes before joining')
const hijack = await b.rpc('save_recipe', { p_household_id: hh.id, p_recipe: { title: 'x' }, p_ingredients: [], p_id: saved.data })
assert(hijack.error, 'B cannot overwrite A recipe before joining')
const notitle = await a.rpc('save_recipe', { p_household_id: hh.id, p_recipe: { title: '  ' }, p_ingredients: [] })
assert(notitle.error, 'recipe without a title is rejected')

const j = await b.rpc('join_household', { p_code: hh.invite_code.toLowerCase() })
assert(!j.error && j.data === hh.id, `B joins via invite code ${j.error?.message ?? ''}`)
const { data: g } = await b.from('grocery_items').select('*').eq('household_id', hh.id)
assert(g.length === 1, 'B now sees shared grocery list')
const { data: members } = await a.from('household_members').select('*').eq('household_id', hh.id)
assert(members.length === 2, 'A sees two members')
const { data: bt2 } = await b.from('nutrition_targets').select('*')
assert(bt2.every(t => t.user_id !== prof.user_id), 'targets stay private after joining')
const upd = await b.from('households').update({ name: 'pwned' }).eq('id', hh.id).select()
assert(upd.data.length === 0, 'non-owner cannot rename household')
const ren = await a.from('households').update({ name: "Aadvik & Shreeya's Kitchen" }).eq('id', hh.id).select()
assert(ren.data.length === 1, 'owner renames household')
const { data: bRecipes2 } = await b.from('recipes').select('id').eq('household_id', hh.id)
assert(bRecipes2.length === 1, 'B sees shared recipes after joining')
console.log('\nALL PASSED')
