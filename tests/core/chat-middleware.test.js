import { describe, expect, it, vi } from "vitest";
import ChatRoomsInitializer from "../../src/satellites/chatRooms.js";

function createChatRooms() {
	const api = {
		config: { general: { defaultMiddlewarePriority: 100 } },
		utils: { objClone: (value) => structuredClone(value) },
	};
	new ChatRoomsInitializer().load(api);
	return api.chatRoom;
}

describe("chat room callback middleware", () => {
	it("runs middleware in priority order, awaiting callbacks and passing replacement payloads", async () => {
		const chat = createChatRooms();
		const calls = [];
		const original = { message: "original" };
		chat.addMiddleware({ name: "later", priority: 20, say: (connection, room, payload, done) => {
			calls.push(payload.message);
			done(null, { message: "final" });
		} });
		chat.addMiddleware({ name: "first", priority: 10, say: (connection, room, payload, done) => {
			calls.push(payload.message);
			payload.message = "changed clone";
			setTimeout(() => done(null, { message: "replacement" }), 0);
		} });
		chat.addMiddleware({ name: "irrelevant", priority: 15 });

		await expect(chat._handleCallbacks({}, "room", "say", original)).resolves.toEqual({ message: "final" });
		expect(calls).toEqual(["original", "replacement"]);
		expect(original).toEqual({ message: "original" });
	});

	it("keeps the payload for falsy results and returns callback data without a payload", async () => {
		const chat = createChatRooms();
		chat.addMiddleware({ name: "one", say: (connection, room, payload, done) => done(null, false), join: (connection, room, done) => done(null, "first", "second") });
		await expect(chat._handleCallbacks({}, "room", "say", { message: "hello" })).resolves.toEqual({ message: "hello" });
		await expect(chat._handleCallbacks({}, "room", "join", null)).resolves.toEqual(["first", "second"]);
		await expect(chat._handleCallbacks({}, "room", "leave", null)).resolves.toBeUndefined();
	});

	it("rejects on callback errors and skips subsequent middleware", async () => {
		const chat = createChatRooms();
		const error = new Error("blocked");
		const later = vi.fn();
		chat.addMiddleware({ name: "first", priority: 1, join: (connection, room, done) => setTimeout(() => done(error), 0) });
		chat.addMiddleware({ name: "later", priority: 2, join: later });
		await expect(chat._handleCallbacks({}, "room", "join", null)).rejects.toBe(error);
		expect(later).not.toHaveBeenCalled();
	});
});
