const { _electron: electron } = require("playwright");
const fs = require("node:fs"), path = require("node:path");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const appRoot = path.resolve(__dirname, "..");
const pluginRoot = path.resolve(appRoot, "../reward-desk-obs");
const out = path.join(appRoot, "test-results");
fs.mkdirSync(out, { recursive: true });
const data = fs.mkdtempSync(path.join(out, "shared-ui-"));
const shared = path.join(data, "common");
const errors = [];
let owner, client;

function options(scope) {
	const packaged = process.argv[scope === "app" ? 2 : 3];
	const env = { ...process.env, REWARD_DESK_TEST_DATA: path.join(data, scope), REWARD_DESK_TEST_SHARED: shared };
	delete env.ELECTRON_RUN_AS_NODE;
	return { ...(packaged ? { executablePath: path.resolve(packaged) } : {}), args: [...(packaged ? [] : [scope === "app" ? appRoot : pluginRoot]), "--test-mode", "--mute-audio"], env, timeout: 30000 };
}

async function endpoint() {
	for (let n = 0; n < 100; n++) {
		try {
			const value = JSON.parse(fs.readFileSync(path.join(shared, "obs-control-endpoint.json")));
			const response = await fetch(value.origin + "/dock/state", { headers: { Authorization: "Bearer " + value.token } });
			if (response.ok) return value;
		} catch {}
		await new Promise(resolve => setTimeout(resolve, 100));
	}
	throw Error("Shared endpoint not ready");
}

(async () => {
	owner = await electron.launch(options("obs"));
	await owner.firstWindow();
	const first = await endpoint();
	client = await electron.launch(options("app"));
	let page = await client.firstWindow();
	page.on("pageerror", error => errors.push(error.message));
	await page.waitForFunction(() => typeof state !== "undefined" && !!state?.steam);
	assert.equal(await page.locator(".window-titlebar").isVisible(), true);
	assert.equal(await page.evaluate(() => desk.taskbarStatus().then(x => x.state)), "testMode");
	await page.locator("#new-reward").click();
	let snapshot = await page.evaluate(() => desk.command("state"));
	const reward = snapshot.rewards[0];
	await page.evaluate(value => desk.command("save", { ...value, title: "Общая награда" }), reward);
	await page.evaluate(value => desk.stashDraft({ ...value, title: "Общий черновик" }), reward);
	await page.evaluate(() => desk.command("steam-demo"));
	snapshot = await page.evaluate(() => desk.command("state"));
	assert.equal(snapshot.rewards[0].title, "Общая награда");
	assert.equal(snapshot.steam.requests.length, 1);
	const overlayPath = new URL(snapshot.overlay.url).pathname + new URL(snapshot.overlay.url).search;
	assert.equal(snapshot.dataPath, shared);
	await page.waitForFunction(() => state?.rewards?.[0]?.title === "Общая награда");
	for (const width of [1360, 1050, 760]) {
		await client.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setSize(width, 860), width);
		await page.waitForTimeout(100);
		await page.screenshot({ path: path.join(out, `shared-${width}.png`) });
	}
	await client.close(); client = null;
	assert.equal(JSON.parse(fs.readFileSync(path.join(shared, "obs-control-endpoint.json"))).pid, first.pid);
	await owner.close(); owner = null;

	owner = await electron.launch(options("app"));
	page = await owner.firstWindow();
	await page.waitForFunction(() => typeof state !== "undefined" && !!state?.steam);
	snapshot = await page.evaluate(() => desk.command("state"));
	assert.equal(snapshot.rewards[0].title, "Общая награда");
	assert.equal(snapshot.drafts[reward.id].value.title, "Общий черновик");
	assert.equal(snapshot.steam.requests.length, 1);
	assert.equal(new URL(snapshot.overlay.url).pathname + new URL(snapshot.overlay.url).search, overlayPath);
	const second = await endpoint();
	const plugin = options("obs");
	const child = spawn(plugin.executablePath || require("electron"), plugin.args, { env: plugin.env, windowsHide: true, stdio: "ignore" });
	await new Promise((resolve, reject) => {
		const timer = setTimeout(() => { child.kill(); reject(Error("Second runtime did not exit")); }, 15000);
		child.on("error", error => { clearTimeout(timer); reject(error); });
		child.on("exit", code => { clearTimeout(timer); code === 0 ? resolve() : reject(Error(`Runtime exit ${code}`)); });
	});
	assert.equal(JSON.parse(fs.readFileSync(path.join(shared, "obs-control-endpoint.json"))).pid, second.pid);
	assert.equal((await page.evaluate(() => desk.command("state"))).rewards.length, 1);
	assert.deepEqual(errors, []);
	console.log("Shared UI passed: OBS owner + desktop window, taskbar, drafts, Steam queue, three widths, reverse startup and no second backend.");
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
	if (client) await client.close().catch(() => {});
	if (owner) await owner.close().catch(() => {});
});
