import { convertToModelMessages, stepCountIs, streamText, validateUIMessages, type UIMessage } from "ai";
import { z } from "zod";
import { AllProvidersBusyError, fallbackModel, type ChainLink } from "@/lib/ai/fallback";
import { ChatContext, systemPrompt, threadTitle } from "@/lib/ai/prompts";
import { chatChain } from "@/lib/ai/providers";
import { buildTools } from "@/lib/ai/tools";
import { errorResponse, HttpError, requireUser } from "@/lib/server/auth";

// Free-tier friendly: answers stream, and a long thread only sends its most recent turns.
export const maxDuration = 120;
const HISTORY = 20;

const Body = z.object({
  messages: z.array(z.any()).min(1).max(400),
  threadId: z.string().uuid().nullable(),
  context: ChatContext.nullable(),
});

export interface ChatMetadata {
  threadId?: string;
  provider?: string;
  /** false when a fallback answered */
  primary?: boolean;
}

/** POST /api/ai/chat: streams the sous-chef's reply (with tool calls) and saves both turns to the thread. */
export async function POST(req: Request) {
  try {
    const { user, db } = await requireUser(req);
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "Invalid request");
    const { threadId: incomingThread, context } = parsed.data;

    const chain = chatChain();
    if (!chain.length) throw new HttpError(503, "The sous-chef isn't set up yet. Add a free GEMINI_API_KEY (Google AI Studio, no card) to the server's environment.");

    const [{ data: profile }, { data: membership }, { data: memories }, { data: weight }] = await Promise.all([
      db.from("profiles").select("display_name, goal_weight_kg, active_household_id, goal, activity, cuisines, kitchen_rules, equipment").eq("user_id", user.id).maybeSingle(),
      db.from("household_members").select("household_id").eq("user_id", user.id).is("deleted_at", null).limit(1).maybeSingle(),
      db.from("ai_memories").select("fact").eq("user_id", user.id).is("deleted_at", null).order("created_at").limit(50),
      db.from("body_weights").select("kg").eq("user_id", user.id).is("deleted_at", null).order("date", { ascending: false }).limit(1).maybeSingle(),
    ]);
    const householdId = profile?.active_household_id ?? membership?.household_id;
    if (!householdId) throw new HttpError(400, "Join or create a household first");

    const tools = buildTools({ db, userId: user.id, householdId, today: context?.today ?? new Date().toISOString().slice(0, 10) });
    const messages = (await validateUIMessages({ messages: parsed.data.messages, tools: tools as unknown as NonNullable<Parameters<typeof validateUIMessages>[0]["tools"]> })) as UIMessage<ChatMetadata>[];
    const last = messages[messages.length - 1];
    const lastText = last.role === "user" ? last.parts.map((p) => (p.type === "text" ? p.text : "")).join(" ") : "";

    // a new conversation gets a thread on its first message
    let threadId = incomingThread;
    if (!threadId) {
      const { data, error } = await db.from("chat_threads").insert({ user_id: user.id, title: threadTitle(lastText) }).select("id").single();
      if (error) throw new Error(error.message);
      threadId = data.id as string;
    }

    let served: ChainLink | null = null;
    const result = streamText({
      model: fallbackModel(chain, (l) => (served = l)),
      system: systemPrompt(
        {
          name: profile?.display_name ?? null,
          goalWeightKg: profile?.goal_weight_kg != null ? Number(profile.goal_weight_kg) : null,
          latestWeightKg: weight?.kg != null ? Number(weight.kg) : null,
          goal: profile?.goal ?? null,
          activity: profile?.activity ?? null,
          cuisines: profile?.cuisines ?? null,
          kitchenRules: profile?.kitchen_rules ?? null,
          equipment: profile?.equipment ?? null,
        },
        (memories ?? []).map((m) => m.fact as string),
        context,
      ),
      messages: await convertToModelMessages(messages.slice(-HISTORY), { tools }),
      tools,
      stopWhen: stepCountIs(6),
      maxRetries: 0, // the chain is the retry
      temperature: 0.4,
    });

    const thread = threadId;
    return result.toUIMessageStreamResponse<UIMessage<ChatMetadata>>({
      originalMessages: messages,
      messageMetadata: ({ part }) => {
        if (part.type === "start") return { threadId: thread };
        if (part.type === "finish") {
          const s = served as ChainLink | null;
          return { threadId: thread, provider: s?.label, primary: s ? s === chain[0] : true };
        }
        return undefined;
      },
      onFinish: async ({ responseMessage, isAborted }) => {
        const s = served as ChainLink | null;
        const rows = [
          ...(last.role === "user" ? [{ user_id: user.id, thread_id: thread, role: "user", content: lastText, parts: last }] : []),
          ...(responseMessage.parts.length
            ? [{ user_id: user.id, thread_id: thread, role: "assistant", content: responseMessage.parts.map((p) => (p.type === "text" ? p.text : "")).join(" ").trim(), parts: responseMessage, provider: s?.label ?? null, model: s?.model.modelId ?? null }]
            : []),
        ];
        if (rows.length) await db.from("chat_messages").insert(rows);
        await db.from("chat_threads").update({ last_message_at: new Date().toISOString() }).eq("id", thread);
        void isAborted;
      },
      onError: (err) => {
        if (err instanceof AllProvidersBusyError || (err as { cause?: unknown })?.cause instanceof AllProvidersBusyError) return "AI is resting. The rest of the app works normally.";
        console.error("chat error", err);
        return err instanceof Error ? `Something went wrong: ${err.message}` : "Something went wrong";
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
