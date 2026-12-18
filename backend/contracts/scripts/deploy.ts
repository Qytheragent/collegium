// Deploys Collegium, approves the vault and allows the payment tokens. Writes deployment.json for the API.
// VAULT_ADDRESS and CODE_HASH must match the API's vault key and code hash.
// USD_TOKEN: comma-separated stablecoin addresses to accept (check each one on the chain's explorer first).
// MOCK_USD=1 deploys a test dollar instead, and only on a local chain.
import { writeFileSync } from "node:fs";
import { isAddress } from "viem";
import { network } from "hardhat";

const { viem } = await network.connect();
const pub = await viem.getPublicClient();
const [deployer] = await viem.getWalletClients();
const chainId = await pub.getChainId();
const local = chainId === 31337;

const vault = process.env.VAULT_ADDRESS as `0x${string}`;
const codeHash = process.env.CODE_HASH as `0x${string}`;
if (!vault || !isAddress(vault) || !/^0x[0-9a-fA-F]{64}$/.test(codeHash ?? "")) throw new Error("set VAULT_ADDRESS (address) and CODE_HASH (32 bytes hex)");
if (process.env.MOCK_USD && !local) throw new Error("MOCK_USD is for a local chain only; set USD_TOKEN to a real stablecoin");
if (process.env.EXPECT_CHAIN_ID && Number(process.env.EXPECT_CHAIN_ID) !== chainId) throw new Error(`RPC is chain ${chainId}, expected ${process.env.EXPECT_CHAIN_ID}`);
const tokens = (process.env.USD_TOKEN ?? "").split(",").map((t) => t.trim()).filter(Boolean) as `0x${string}`[];
for (const t of tokens) {
  if (!isAddress(t)) throw new Error(`USD_TOKEN ${t} is not an address`);
  if (!(await pub.getCode({ address: t }))) throw new Error(`USD_TOKEN ${t} has no contract on chain ${chainId}`);
}
console.log(`chain ${chainId}, deployer ${deployer.account.address}, balance ${await pub.getBalance({ address: deployer.account.address })} wei`);

const lab = await viem.deployContract("Collegium", [deployer.account.address]);
await lab.write.approveVault([vault, codeHash]);
const out: Record<string, unknown> = { contract: lab.address, chainId, owner: deployer.account.address, vault, deployedAt: new Date().toISOString() };
if (process.env.MOCK_USD) tokens.push((await viem.deployContract("MockUSD")).address);
for (const t of tokens) await lab.write.setAllowedToken([t, true]);
if (tokens.length) out.usd = tokens[0];
writeFileSync("deployment.json", JSON.stringify(out, null, 2));
console.log(out);
