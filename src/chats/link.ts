import type { TelegramManager } from "../telegram/manager.js";
import type { PersonIds } from "../whatsapp/identity.js";
import type { WhatsAppManager } from "../whatsapp/manager.js";
import { platformOf } from "./store.js";

/** What routes need from a linked chat app. WhatsApp and Telegram both provide it. */
export type ChatLink = Pick<WhatsAppManager,
  "sendText" | "sendGif" | "sendVoice" | "sendSticker" | "pinMessage" | "reactMessage" | "profilePicture" | "onlineNow" | "inChatList" | "followChats"> & {
  status(userId: number): { status: string; me: PersonIds | null };
};

export const platformName = (p: "whatsapp" | "telegram") => (p === "telegram" ? "Telegram" : "WhatsApp");

/** The app a chat id belongs to: "<id>@tg" / "<id>@tgg" (or a direct key of them) is Telegram. */
export function linkFor(wa: WhatsAppManager | null | undefined, tg: TelegramManager | null | undefined, id: string | null | undefined): ChatLink | null {
  return (platformOf(id) === "telegram" ? tg : wa) ?? null;
}
