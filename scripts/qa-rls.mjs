// QA: extended RLS / household-boundary / storage checks against LOCAL Supabase (complements smoke-auth.mjs).
// Three users: A (owner), B (joins A's household), C (outsider). Cleans up its users at the end.
//   npm run test:rls
import { createClient } from '@supabase/supabase-js'

const URL = 'http://127.0.0.1:54321'
const KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY
const MAIL = 'http://127.0.0.1:54324'
if (!/127\.0\.0\.1|localhost/.test(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '')) {
  console.error('Refusing to run: .env.local does not point at local Supabase'); process.exit(1)
}
let failures = 0
const check = (c, m) => { if (c) console.log('ok -', m); else { failures++; console.error('FAIL -', m) } }

async function signIn(email) {
  const sb = createClient(URL, KEY, { auth: { persistSession: false } })
  await sb.auth.signInWithOtp({ email })
  await new Promise(r => setTimeout(r, 800))
  const list = await (await fetch(`${MAIL}/api/v1/search?query=to:${encodeURIComponent(email)}`)).json()
  const msg = await (await fetch(`${MAIL}/api/v1/message/${list.messages[0].ID}`)).json()
  const code = msg.HTML.match(/>\s*(\d{6})\s*</)?.[1]
  const v = await sb.auth.verifyOtp({ email, token: code, type: 'email' })
  if (v.error) throw v.error
  return { sb, id: v.data.user.id }
}

const stamp = Date.now()
const A = await signIn(`qa-a-${stamp}@example.test`)
const B = await signIn(`qa-b-${stamp}@example.test`)
const C = await signIn(`qa-c-${stamp}@example.test`)
const anon = createClient(URL, KEY, { auth: { persistSession: false } })
const hh = (await A.sb.from('profiles').select('active_household_id').single()).data.active_household_id
const code = (await A.sb.from('households').select('invite_code').eq('id', hh).single()).data.invite_code

// ── Shared tables: written by A, visible to B after joining, never to C ──
const pantry = await A.sb.from('pantry_items').insert({ household_id: hh, name: 'Chicken thigh', qty_g: 500, location: 'fridge' }).select().single()
const plan = await A.sb.from('meal_plan_entries').insert({ household_id: hh, date: '2026-12-03', slot: 'dinner', servings: 2, for_user_ids: [A.id] }).select().single()
check(!pantry.error && !plan.error, `A writes pantry + plan ${pantry.error?.message ?? ''} ${plan.error?.message ?? ''}`)
const j = await B.sb.rpc('join_household', { p_code: code })
check(!j.error, 'B joins A household')
for (const t of ['pantry_items', 'meal_plan_entries', 'stores']) {
  const b = (await B.sb.from(t).select('id').eq('household_id', hh)).data ?? []
  const c = (await C.sb.from(t).select('id').eq('household_id', hh)).data ?? []
  check(b.length > 0, `B sees shared ${t}`)
  check(c.length === 0, `C (outsider) cannot see ${t}`)
}
check((await C.sb.from('pantry_items').insert({ household_id: hh, name: 'x' })).error, 'C cannot insert into A pantry')
check(((await C.sb.from('pantry_items').update({ qty_g: 0 }).eq('id', pantry.data.id).select()).data ?? []).length === 0, 'C cannot edit A pantry')
check(((await C.sb.from('pantry_items').delete().eq('id', pantry.data.id).select()).data ?? []).length === 0, 'C cannot delete A pantry')
check(((await B.sb.from('pantry_items').update({ qty_g: 300 }).eq('id', pantry.data.id).select()).data ?? []).length === 1, 'B (member) can edit shared pantry')

// ── Private tables stay private even inside the household ──
const thread = await A.sb.from('chat_threads').insert({ user_id: A.id, title: 'Changezi swaps' }).select().single()
const msg = await A.sb.from('chat_messages').insert({ user_id: A.id, thread_id: thread.data?.id, role: 'user', content: 'out of cashews' }).select().single()
const mem = await A.sb.from('ai_memories').insert({ user_id: A.id, fact: 'No tomatoes in daal chawal' }).select().single()
const act = await A.sb.from('action_log').insert({ user_id: A.id, actor: 'ai', action: 'insert', table_name: 'grocery_items' }).select().single()
check(!thread.error && !msg.error && !mem.error && !act.error, `A writes chat, memory, action log ${[thread, msg, mem, act].map(x => x.error?.message ?? '').join(' ')}`)
for (const t of ['chat_threads', 'chat_messages', 'ai_memories', 'action_log', 'nutrition_targets', 'training_schedule', 'body_weights', 'food_logs', 'day_overrides']) {
  const b = (await B.sb.from(t).select('*').eq('user_id', A.id)).data ?? []
  check(b.length === 0, `B (same household) cannot read A's ${t}`)
}
check((await B.sb.from('chat_messages').insert({ user_id: A.id, thread_id: thread.data.id, role: 'user', content: 'x' })).error, "B cannot post into A's chat")
check(((await B.sb.from('nutrition_targets').update({ kcal: 9999 }).eq('user_id', A.id).select()).data ?? []).length === 0, "B cannot change A's targets")
check(((await B.sb.from('ai_memories').update({ fact: 'pwned' }).eq('id', mem.data.id).select()).data ?? []).length === 0, "B cannot change A's memories")
const bLog = await B.sb.from('food_logs').insert({ user_id: B.id, log_date: '2026-12-02', meal_slot: 'lunch', kind: 'food', name: 'Egg', kcal: 70, protein_g: 6, carbs_g: 0, fat_g: 5 }).select().single()
check(!bLog.error, 'B logs own food')
check(((await B.sb.from('food_logs').update({ user_id: A.id }).eq('id', bLog.data.id).select()).error) != null || ((await A.sb.from('food_logs').select('id').eq('id', bLog.data.id)).data ?? []).length === 0, 'B cannot re-assign its log into A diary')
check((await B.sb.from('profiles').update({ goal_weight_kg: 50 }).eq('user_id', A.id).select()).data?.length === 0, "B cannot edit A's profile")

// ── Anonymous (logged-out) client sees nothing private or shared ──
for (const t of ['households', 'pantry_items', 'grocery_items', 'food_logs', 'body_weights', 'chat_messages', 'ai_memories', 'recipes', 'profiles', 'deleted_rows']) {
  const r = await anon.from(t).select('*').limit(5)
  check((r.data ?? []).length === 0, `anon cannot read ${t}${r.error ? ` (${r.error.code})` : ''}`)
}
check((await anon.from('grocery_items').insert({ household_id: hh, name: 'x' })).error, 'anon cannot write')

// ── Storage: household-media shared with members only; user-media private ──
const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 10, 73, 68, 65, 84, 120, 156, 99, 0, 1, 0, 0, 5, 0, 1, 13, 10, 45, 180, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130])
const hPath = `${hh}/recipe/qa/${stamp}.png`
const up = await A.sb.storage.from('household-media').upload(hPath, new Blob([png], { type: 'image/png' }))
check(!up.error, `A uploads a household photo ${up.error?.message ?? ''}`)
check(!(await B.sb.storage.from('household-media').download(hPath)).error, 'B (member) can download it')
check((await C.sb.storage.from('household-media').download(hPath)).error, 'C (outsider) cannot download it')
check((await anon.storage.from('household-media').download(hPath)).error, 'anon cannot download it')
check((await C.sb.storage.from('household-media').upload(`${hh}/recipe/qa/c-${stamp}.png`, new Blob([png], { type: 'image/png' }))).error, 'C cannot upload into A household folder')
const signed = await C.sb.storage.from('household-media').createSignedUrl(hPath, 60)
check(signed.error || !signed.data?.signedUrl, 'C cannot mint a signed URL for it')
const uPath = `${A.id}/qa-${stamp}.png`
const up2 = await A.sb.storage.from('user-media').upload(uPath, new Blob([png], { type: 'image/png' }))
check(!up2.error, `A uploads a private photo ${up2.error?.message ?? ''}`)
check((await B.sb.storage.from('user-media').download(uPath)).error, "B cannot download A's private photo")
check((await A.sb.storage.from('household-media').upload(`${hh}/qa/${stamp}.exe`, new Blob(['MZ'], { type: 'application/x-msdownload' }))).error, 'bucket rejects non-image uploads')

// ── Tombstones: private hard deletes don't leak to household members ──
await A.sb.from('body_weights').insert({ user_id: A.id, date: '2026-12-02', kg: 86.4 })
const w = (await A.sb.from('body_weights').select('id').eq('date', '2026-12-02').single()).data
await A.sb.from('body_weights').delete().eq('id', w.id)
const tb = (await B.sb.from('deleted_rows').select('*').eq('row_id', w.id)).data ?? []
const ta = (await A.sb.from('deleted_rows').select('*').eq('row_id', w.id)).data ?? []
check(ta.length === 1, 'A sees its own tombstone')
check(tb.length === 0, "B does not see A's private tombstone")
// child rows (no owner column) currently produce owner-less tombstones visible to every signed-in user
const recipe = await A.sb.rpc('save_recipe', { p_household_id: hh, p_recipe: { title: 'QA tmp' }, p_ingredients: [{ name: 'Salt' }] })
const ing = (await A.sb.from('recipe_ingredients').select('id').eq('recipe_id', recipe.data)).data[0]
await A.sb.rpc('save_recipe', { p_household_id: hh, p_recipe: { title: 'QA tmp' }, p_ingredients: [], p_id: recipe.data })
const leak = (await C.sb.from('deleted_rows').select('table_name,row_id').eq('row_id', ing.id)).data ?? []
check(leak.length === 0, `C (outsider) does not see tombstones of A's recipe_ingredients${leak.length ? ' (LEAK: ids only, no content)' : ''}`)

// ── Leaving revokes access ──
check(!(await B.sb.rpc('leave_household', { p_household_id: hh })).error, 'B leaves')
check(((await B.sb.from('pantry_items').select('id').eq('household_id', hh)).data ?? []).length === 0, 'B loses pantry access after leaving')
check((await B.sb.storage.from('household-media').download(hPath)).error, 'B loses photo access after leaving')

// ── Cleanup (service role, local only) ──
if (SERVICE) {
  const admin = createClient(URL, SERVICE, { auth: { persistSession: false } })
  await admin.storage.from('household-media').remove([hPath])
  await admin.storage.from('user-media').remove([uPath])
  for (const u of [A, B, C]) await admin.auth.admin.deleteUser(u.id)
  await admin.from('households').delete().eq('id', hh)
  console.log('cleaned up 3 QA users')
}
console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED')
process.exit(failures ? 1 : 0)
