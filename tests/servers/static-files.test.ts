import fs from "fs";
import http from "http";
import path from "path";
import { describe, beforeAll, afterAll, it, expect } from "vitest";

import Engine from "../../lib/engine";
import { sleep } from "../../src/utils";
import { API } from "../../src/interfaces/api.interface";

const engine = new Engine({ rootPath: `${process.cwd()}/example` });

let api: API;
let publicDir: string;
// directory that shares the "public" prefix but lives outside of it
let siblingDir: string;
let port: number;

const PUBLIC_CONTENT = "inside-public";
const SECRET_CONTENT = "outside-public";

/**
 * Raw GET that doesn't normalize the request target (like `curl --path-as-is`).
 */
const rawGet = (target: string): Promise<{ status: number; body: string }> =>
	new Promise((resolve, reject) => {
		http
			.get({ host: "127.0.0.1", port, path: target }, (res) => {
				let body = "";
				res.on("data", (chunk) => (body += chunk));
				res.on("end", () => resolve({ status: res.statusCode as number, body }));
			})
			.on("error", reject);
	});

describe("Servers: static files", function () {
	beforeAll(async () => {
		api = await engine.start();
		port = api.config.servers.web.port;

		publicDir = path.normalize(api.config.general.paths.public);
		siblingDir = `${publicDir}-private`;

		fs.mkdirSync(siblingDir, { recursive: true });
		fs.writeFileSync(path.join(publicDir, "static-test.txt"), PUBLIC_CONTENT);
		fs.writeFileSync(path.join(siblingDir, "secret.txt"), SECRET_CONTENT);
	});

	afterAll(async () => {
		fs.rmSync(path.join(publicDir, "static-test.txt"), { force: true });
		fs.rmSync(siblingDir, { recursive: true, force: true });
		await engine.stop();
	});

	it("serves files from the public directory", async () => {
		const res = await rawGet("/public/static-test.txt");

		expect(res.status).toBe(200);
		expect(res.body).toBe(PUBLIC_CONTENT);
	});

	it("serves absolute paths that are inside the public directory", async () => {
		const res = await rawGet(`/public/${publicDir}/static-test.txt`);

		expect(res.status).toBe(200);
		expect(res.body).toBe(PUBLIC_CONTENT);
	});

	it("blocks relative path traversal", async () => {
		const res = await rawGet("/public/../../../../../../../etc/passwd");

		expect(res.status).toBe(404);
		expect(res.body).not.toContain("root:");
	});

	it("blocks traversal behind an absolute public path (doubled slash)", async () => {
		const res = await rawGet(`/public/${publicDir}/../../../../../../../../../etc/passwd`);

		expect(res.status).toBe(404);
		expect(res.body).not.toContain("root:");
	});

	it("blocks absolute paths outside the public directory", async () => {
		const res = await rawGet("/public//etc/passwd");

		expect(res.status).toBe(404);
		expect(res.body).not.toContain("root:");
	});

	it("blocks sibling directories that only share the public path prefix", async () => {
		const relative = await rawGet("/public/../public-private/secret.txt");
		const absolute = await rawGet(`/public/${siblingDir}/secret.txt`);

		expect(relative.status).toBe(404);
		expect(relative.body).not.toContain(SECRET_CONTENT);
		expect(absolute.status).toBe(404);
		expect(absolute.body).not.toContain(SECRET_CONTENT);
	});

	it("answers 404 for missing files instead of leaving the request hanging", async () => {
		const res = await rawGet("/public/does-not-exist.txt");

		expect(res.status).toBe(404);
	});

	it("does not crash on NUL bytes in the path", async () => {
		const res = await rawGet("/public/static-test.txt%00.png");

		expect(res.status).toBe(404);
	});

	it.skipIf(process.getuid?.() === 0)("does not crash when the file can't be read", async () => {
		const locked = path.join(publicDir, "static-locked.txt");
		fs.writeFileSync(locked, "locked");
		fs.chmodSync(locked, 0o000);

		try {
			const res = await rawGet("/public/static-locked.txt");
			expect(res.status).toBe(404);
			expect(res.body).not.toContain("locked");
		} finally {
			fs.rmSync(locked, { force: true });
		}
	});

	it("does not crash the process when a websocket client requests a file", async () => {
		api.config.servers.websocket.clientUrl = `http://localhost:${port}`;
		const StellarClient = eval(api.servers.servers.websocket._compileClientJS());
		const Socket = api.servers.servers.websocket.server.Socket;
		const client = new StellarClient({}, new Socket(`http://localhost:${port}`));
		await sleep(100);
		await client.connect();

		const found = await client.file("static-test.txt");
		expect(found.content).toBe(PUBLIC_CONTENT);

		const missing = await client.file("does-not-exist.txt");
		expect(missing.error).toBeTruthy();

		const outside = await client.file(`${publicDir}/../../../../../../../../etc/passwd`);
		expect(outside.error).toBeTruthy();
		expect(outside.content).toBeNull();

		const absolute = await client.file("/etc/passwd");
		expect(absolute.error).toBeTruthy();
		expect(absolute.content).toBeNull();

		for (const invalid of [1234, ["static-test.txt"], { a: 1 }, "static-test.txt\u0000.png"]) {
			const response = await client.file(invalid);
			expect(response.error).toBeTruthy();
			expect(response.content).toBeNull();
		}

		// the server is still alive
		const res = await rawGet("/public/static-test.txt");
		expect(res.status).toBe(200);
	});
});
