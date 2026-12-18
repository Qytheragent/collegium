// Local stack for working on the frontend: own hardhat chain, contract + mock USD, vault API, worker, inference.
// Writes frontend/.env.local, then keeps running until Ctrl+C.
// Run from backend/api: PYTHON=<python with worker/requirements.txt> node scripts/dev-stack.mjs
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { createPublicClient, createWalletClient, defineChain, http, keccak256 } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const ROOT = resolve(import.meta.dirname, "../..");
const PY = process.env.PYTHON ?? "python";
const PORT0 = Number(process.env.DEV_PORT ?? 18545); // away from 8545, where other projects run their dev node
const PORTS = { chain: PORT0, api: PORT0 + 242, infer: PORT0 + 243 };
// Hardhat's well-known public dev accounts. Never use them on a real network.
const DEPLOYER = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const VAULT = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const USERS = [
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
  "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",
];
const RPC = `http://127.0.0.1:${PORTS.chain}`;
const chain = defineChain({ id: 31337, name: "local", nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: http() });
const deployer = createWalletClient({ chain, transport: http(), account: privateKeyToAccount(DEPLOYER) });
const art = (n) => JSON.parse(readFileSync(join(ROOT, `contracts/artifacts/contracts/${n}.sol/${n}.json`), "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const free = (port) => new Promise((r) => { const s = createServer().once("error", () => r(false)).listen(port, "127.0.0.1", () => s.close(() => r(true))); });
const procs = [];
const start = (name, cmd, args, opts = {}) => {
  // The chain's stdout is never read, so it must not be a pipe: a full pipe blocks the node.
  const p = spawn(cmd, args, { ...opts, shell: cmd === "npx", stdio: ["ignore", name === "chain" ? "ignore" : "pipe", "pipe"] });
  const tag = (d) => process.stdout.write(String(d).split("\n").filter((l) => l.trim() && !/it\/s\]|B\/s\]/.test(l)).map((l) => `[${name}] ${l}\n`).join(""));
  p.stdout?.on("data", tag);
  p.stderr.on("data", tag);
  procs.push(p);
};
const stop = () => { for (const p of procs) p.kill(); process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

for (const [k, p] of Object.entries(PORTS)) if (!(await free(p))) throw new Error(`port ${p} (${k}) is in use`);
start("chain", "npx", ["hardhat", "node", "--port", String(PORTS.chain)], { cwd: join(ROOT, "contracts") });
for (let i = 0; ; i++) { try { await pub.getBlockNumber(); break; } catch { if (i > 60) throw new Error("chain did not start"); await sleep(1500); } }

const deploy = async (a, args) => (await pub.waitForTransactionReceipt({ hash: await deployer.deployContract({ abi: a.abi, bytecode: a.bytecode, args }) })).contractAddress;
const lab = art("Collegium"), usd = art("MockUSD");
const contract = await deploy(lab, [deployer.account.address]);
const usdToken = await deploy(usd, []);
const call = async (address, abi, functionName, args) => pub.waitForTransactionReceipt({ hash: await deployer.writeContract({ address, abi, functionName, args }) });
const CODE_HASH = keccak256(readFileSync(join(ROOT, "worker/train.py")));
await call(contract, lab.abi, "approveVault", [privateKeyToAccount(VAULT).address, CODE_HASH]);
await call(contract, lab.abi, "setAllowedToken", [usdToken, true]);
for (const k of USERS) await call(usdToken, usd.abi, "mint", [privateKeyToAccount(k).address, 1_000_000_000n]); // 1,000 USDM each

const dataDir = join(ROOT, "api/.dev-data", String(Date.now()));
mkdirSync(dataDir, { recursive: true });
const env = { ...process.env, RPC_URL: RPC, CONTRACT: contract, VAULT_PRIVATE_KEY: VAULT, CODE_HASH,
  DATA_KEY: "ab".repeat(32), BOX_SECRET_KEY: "cd".repeat(32), PORT: String(PORTS.api), INFER_URL: `http://127.0.0.1:${PORTS.infer}`,
  DATA_DIR: dataDir, PYTHON: PY, TRAIN_EPOCHS: process.env.TRAIN_EPOCHS ?? "3", PYTHONUNBUFFERED: "1" };
start("infer", PY, [join(ROOT, "worker/serve.py")], { env: { ...env, PORT: String(PORTS.infer) } });
start("api", "node", ["src/server.mjs"], { cwd: join(ROOT, "api"), env });
start("worker", "node", ["src/worker.mjs"], { cwd: join(ROOT, "api"), env });

writeFileSync(join(ROOT, "../frontend/.env.local"), [
  "# Written by backend/api/scripts/dev-stack.mjs for local testing only.",
  `NEXT_PUBLIC_CHAIN_ID=31337`, `NEXT_PUBLIC_CHAIN_NAME=Local chain`, `NEXT_PUBLIC_RPC_URL=${RPC}`,
  `NEXT_PUBLIC_CONTRACT=${contract}`, `NEXT_PUBLIC_USD_TOKEN=${usdToken}`, `VAULT_URL=http://127.0.0.1:${PORTS.api}`,
  `NEXT_PUBLIC_DEV_WALLET_KEYS=${USERS.join(",")}`, "",
].join("\n"));
console.log(`READY contract ${contract} usd ${usdToken} api :${PORTS.api}`);
