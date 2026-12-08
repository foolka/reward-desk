const { _electron: electron } = require("playwright");
const fs = require("node:fs"), path = require("node:path");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { Store } = require("../core/store.cjs");
const { initialReward } = require("../core/model.cjs");
const { createShared } = require("../core/shared-profile.cjs");
const { PrivateStorage } = require("../core/private-storage.cjs");
const appRoot = path.resolve(__dirname, ".."), pluginRoot = path.resolve(appRoot, "../reward-desk-obs");
const out = path.join(appRoot, "test-results"); fs.mkdirSync(out, { recursive: true });
const root = fs.mkdtempSync(path.join(out, "private-ui-"));
const cleanEnv = { ...process.env }; delete cleanEnv.ELECTRON_RUN_AS_NODE;
let running;

// Each fixture starts a real Electron profile with an independently generated key.
function seed(scope, parent) {
	const dir = path.join(parent, "fixture-" + scope);
	fs.mkdirSync(dir);
	const result = spawnSync(require("electron"), [path.join(__dirname, "private-storage-fixture.cjs")], {
		env: { ...cleanEnv, REWARD_PRIVATE_FIXTURE: dir }, windowsHide: true, timeout: 30000, encoding: "utf8",
	});
	assert.equal(result.status, 0, "Fixture must finish successfully");
	const store = new Store(dir);
	store.putReward({ ...initialReward("audio"), title: "Source " + scope });
	store.close();
	return { root: dir, scope };
}

// Test mode forbids Twitch connections and OBS setup while using real private storage.
async function launch(scope, profile, shared) {
	const packaged = process.argv[scope === "app" ? 2 : 3];
	running = await electron.launch({ ...(packaged ? { executablePath: path.resolve(packaged) } : {}),
		args: [...(packaged ? [] : [scope === "app" ? appRoot : pluginRoot]), "--test-mode", "--mute-audio"],
		env: { ...cleanEnv, REWARD_DESK_TEST_DATA: profile, REWARD_DESK_TEST_SHARED: shared }, timeout: 30000,
	});
	const page = await running.firstWindow();
	await page.waitForFunction(async () => typeof desk !== "undefined" && !!(await desk.command("state"))?.steam);
	return page;
}

(async () => {
	for (const authority of ["obs", "app"]) {
		const dir = path.join(root, authority); fs.mkdirSync(dir);
		const sources = [seed("app", dir), seed("obs", dir)];
		const primary = sources.find(item => item.scope === authority), other = sources.find(item => item !== primary);
		const keys = sources.map(item => JSON.parse(fs.readFileSync(path.join(item.root, "Local State"))).os_crypt.encrypted_key);
		assert.notEqual(keys[0], keys[1]);
		const shared = path.join(dir, "shared");
		await createShared({ destination: shared, primary, candidates: sources });
		if (authority === "obs") fs.unlinkSync(path.join(shared, "private-key.json")); // Reproduce already-created 0.15.0 profile.
		else fs.renameSync(path.join(primary.root, "Local State"), path.join(primary.root, "Local State.saved")); // New migration is self-contained.
		const before = fs.readFileSync(path.join(shared, "auth.bin"));
		let page = await launch(other.scope, other.root, shared);
		let snapshot = await page.evaluate(() => desk.command("state"));
		assert.equal(snapshot.auth.user.login, "synthetic");
		assert.equal(snapshot.rewards[0].title, "Source " + authority);
		assert.deepEqual(fs.readFileSync(path.join(shared, "auth.bin")), before);
		const vault = new PrivateStorage(shared); vault.initialize();
		assert.equal(vault.load("obs-control.bin").password, "synthetic-password");
		const updated = vault.load("auth.bin"); updated.user.login = "synthetic-refreshed";
		vault.save("auth.bin", updated);
		await running.close(); running = null;
		page = await launch(primary.scope, primary.root, shared);
		snapshot = await page.evaluate(() => desk.command("state"));
		assert.equal(snapshot.auth.user.login, "synthetic-refreshed");
		assert.equal(snapshot.rewards[0].title, "Source " + authority);
		await running.close(); running = null;
		assert.deepEqual(fs.readFileSync(path.join(primary.root, "auth.bin")), before);
		console.log(`Private storage passed: ${authority} authoritative, different real Electron keys, reverse startup, token save/reopen, OBS password, originals unchanged.`);
	}
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => { if (running) await running.close().catch(() => {}); });
