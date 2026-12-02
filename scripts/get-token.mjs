// Local-only helper: signs a test user in via Mailpit and prints an access token.
import { createClient } from "@supabase/supabase-js";
const sb = createClient("http://127.0.0.1:54321", process.env.KEY, { auth: { persistSession: false } });
const email = process.argv[2] ?? "api-test@example.test";
await sb.auth.signInWithOtp({ email });
await new Promise((r) => setTimeout(r, 800));
const list = await (await fetch(`http://127.0.0.1:54324/api/v1/search?query=to:${encodeURIComponent(email)}`)).json();
const msg = await (await fetch(`http://127.0.0.1:54324/api/v1/message/${list.messages[0].ID}`)).json();
const code = msg.HTML.match(/>\s*(\d{6})\s*</)[1];
const { data } = await sb.auth.verifyOtp({ email, token: code, type: "email" });
console.log(data.session.access_token);
