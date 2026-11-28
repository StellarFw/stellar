import { describe, beforeAll, afterAll, it, afterEach, vi } from "vitest";

import Engine from "../../lib/engine";
import { expect } from "vitest";
import { API } from "../../src/interfaces/api.interface";

const engine = new Engine({ rootPath: `${process.cwd()}/example` });

let api: API;

describe("Core: Event", () => {
	beforeAll(async () => {
		api = await engine.start();
	});

	afterAll(() => engine.stop());

	afterEach(async () => {
		await api.events.events.delete("prog");
	});

	it("event methods should exist", () => {
		expect(api.events).toBeTypeOf("object");
		expect(api.events.fire).toBeTypeOf("function");
		expect(api.events.listener).toBeTypeOf("function");
	});

	it("can read events from the listeners folder", () => {
		expect(api.events.events.has("example")).toBeTruthy();
	});

	it("event.listener", () => {
		api.events.listener("prog", (api, params, next) => {});
		expect(api.events.events.has("prog")).toBeTruthy();
	});

	it("event.fire", async () => {
		await expect(api.events.fire("example", { value: "" })).resolves.toMatchObject({
			value: "thisIsATest",
		});
	});

	it("listeners need an event name and a run function", () => {
		expect(api.events._listenerObj({})).toBeFalsy();
		expect(api.events._listenerObj({ event: "example" })).toBeFalsy();
		expect(
			api.events._listenerObj({
				event: "example",
				run: (api, params, next) => {},
			}),
		).toBeTruthy();
	});

	it("listeners can have a priority value", () => {
		api.events.listener(
			"prog",
			(api, params, next) => {
				next();
			},
			200,
		);
		expect(api.events.events.get("prog")[0].priority).toBe(200);
	});

	it("listeners have a default priority", () => {
		api.events.listener("prog", (api, params, next) => {
			next();
		});

		expect(api.events.events.get("prog")[0].priority).toBe(api.config.general.defaultListenerPriority);
	});

	it("listeners are executed in order", async () => {
		api.events.listener(
			"prog",
			(api, params, next) => {
				params.value += "1";
				next();
			},
			10,
		);

		api.events.listener(
			"prog",
			(api, params, next) => {
				params.value += "0";
				next();
			},
			5,
		);

		await expect(api.events.fire("prog", { value: "test" })).resolves.toMatchObject({ value: "test01" });
	});

	it("starts callback listeners without waiting for earlier listeners", async () => {
		const started: number[] = [];
		let finishFirst: () => void;
		api.events.listener("prog", (_api, _params, next) => {
			started.push(1);
			finishFirst = next;
		});
		api.events.listener("prog", (_api, _params, next) => {
			started.push(2);
			next();
		});

		const data = { value: "original" };
		const result = api.events.fire("prog", data);
		expect(started).toEqual([1, 2]);
		finishFirst();
		await expect(result).resolves.toBe(data);
	});

	it("does not run listeners added during dispatch until the next event", async () => {
		const added = vi.fn((_api, _params, next) => next());
		let finish: () => void;
		api.events.listener("prog", (_api, _params, next) => {
			api.events.listener("prog", added);
			next();
		});
		api.events.listener("prog", (_api, _params, next) => { finish = next; });
		const result = api.events.fire("prog", {});
		expect(added).not.toHaveBeenCalled();
		finish();
		await result;
	});

	it("reads multiple events in the same listener", () => {
		expect(api.events.events.has("multiple")).toBeTruthy();
		expect(api.events.events.has("multiple_two")).toBeTruthy();
	});

	it("can execute a multiply event", async () => {
		await expect(api.events.fire("multiple", { value: "raw" })).resolves.toMatchObject({
			value: "raw_mod",
		});
	});
});
