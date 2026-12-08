const { app, safeStorage } = require("electron");
const fs = require("node:fs"), path = require("node:path");
const root = process.env.REWARD_PRIVATE_FIXTURE;
if (!root || !path.basename(root).startsWith("fixture-")) throw Error("Isolated fixture required");
app.setPath("userData", root);
app.whenReady().then(() => {
	const data = {
		"auth.bin": { clientId: "syntheticclient00000000000", user: { id: "1", login: "synthetic", displayName: "Synthetic" }, token: { accessToken: "synthetic-access", refreshToken: "synthetic-refresh" } },
		"auth-pending.bin": null,
		"obs-control.bin": { host: "127.0.0.1", port: 4455, password: "synthetic-password" },
	};
	for (const [name, value] of Object.entries(data)) fs.writeFileSync(path.join(root, name), safeStorage.encryptString(JSON.stringify(value)));
	app.quit();
}).catch(() => app.exit(1));
