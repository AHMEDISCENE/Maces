import Fastify from "fastify";
import { expect, it, vi } from "vitest";
import { registerChatRoutes } from "./routes/chats.js";

it.each([
  ["WhatsApp", "2340001@s.whatsapp.net"],
  ["Telegram", "123@tg"],
])("sends the generated invite URL in a private %s message", async (platform, memberKey) => {
  const app = Fastify();
  const sendText = vi.fn().mockResolvedValue("queued");
  type Context = Parameters<typeof registerChatRoutes>[1];
  await registerChatRoutes(app, {
    db: { query: async () => ({ rows: [{ one: 1 }] }) } as unknown as Context["db"],
    sharing: {
      members: async () => [{ memberKey }],
      conversation: async () => ({ title: "Weekend Calls" }),
    } as unknown as Context["sharing"],
    wa: platform === "WhatsApp" ? { sendText } as unknown as Context["wa"] : null,
    tg: platform === "Telegram" ? { sendText } as unknown as Context["tg"] : null,
    calls: null,
    appOrigin: "https://maces.test",
    requireUser: () => 7,
  });

  try {
    const response = await app.inject({
      method: "POST",
      url: "/api/invites",
      payload: { conversationId: 12, sendToMemberKey: memberKey },
    });
    expect(response.statusCode).toBe(200);
    const invite = response.json();
    expect(invite.link).toBe(`https://maces.test/invite/${invite.token}`);
    expect(invite.sent).toBe("queued");
    expect(sendText).toHaveBeenCalledExactlyOnceWith(
      7, memberKey,
      `Join me on Maces to see each other's Solana trades in Weekend Calls, with a risk check on every token: ${invite.link}`,
      "invite",
    );
  } finally {
    await app.close();
  }
});
