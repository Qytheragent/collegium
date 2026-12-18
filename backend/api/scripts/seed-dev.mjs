// Puts a few sample models on the local dev chain so the pages can be seen with content.
// Uses hardhat's public dev accounts; never point this at a real chain.
import { readFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { createPublicClient, createWalletClient, defineChain, http, parseEther, zeroAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const RPC = `http://127.0.0.1:${process.env.DEV_PORT ?? 8545}`;
const KEYS = {
  vault: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  creator: "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  alice: "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
  bob: "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",
};
const chain = defineChain({ id: 31337, name: "local", nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: http() });
const { abi } = JSON.parse(readFileSync(join(resolve(import.meta.dirname, "../.."), "contracts/artifacts/contracts/Collegium.sol/Collegium.json"), "utf8"));
const info = await (await fetch(`http://127.0.0.1:${Number(process.env.DEV_PORT ?? 8545) + 242}/api/vault/info`)).json();
const call = async (who, functionName, args) => {
  const w = createWalletClient({ chain, transport: http(), account: privateKeyToAccount(KEYS[who]) });
  await pub.waitForTransactionReceipt({ hash: await w.writeContract({ address: info.contract, abi, functionName, args }) });
};
const vault = privateKeyToAccount(KEYS.vault).address;
const first = Number(await pub.readContract({ address: info.contract, abi, functionName: "modelCount" }));
const MODELS = [
  ["Helix", "genetics", "Which gene causes a condition, how it is inherited, and what it does to the body.", parseEther("0.0001"), 0],
  ["Ledger", "tax law", "Indonesian tax rules for small businesses, with the article that says so.", parseEther("0.0002"), 1],
  ["Kiln", "ceramics", "Glaze chemistry and firing schedules for stoneware and porcelain.", 0n, 1],
];
for (const [i, [name, domain, description, queryPrice, joinPolicy]] of MODELS.entries()) {
  await call("creator", "createModel", [{ name, domain, description, baseModel: "Qwen/Qwen3-0.6B", payToken: zeroAddress, vault, queryPrice, joinPolicy }]);
  const id = BigInt(first + i);
  await call("alice", "join", [id, "field notes"]);
  if (joinPolicy === 1) await call("bob", "join", [id, "case files"]);
  console.log(`model ${id}: ${name}`);
}
