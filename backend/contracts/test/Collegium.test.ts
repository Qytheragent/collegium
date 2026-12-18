import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import { keccak256, toHex, zeroAddress, parseEther } from "viem";

const { viem, networkHelpers } = await network.connect();

const roundTypes = {
  Result: [{ name: "account", type: "address" }, { name: "improvementMicro", type: "uint64" }],
  Round: [
    { name: "modelId", type: "uint256" }, { name: "round", type: "uint32" }, { name: "adapterHash", type: "bytes32" },
    { name: "baseEvalMilli", type: "uint32" }, { name: "evalMilli", type: "uint32" }, { name: "results", type: "Result[]" },
  ],
} as const;

async function setup() {
  const [owner, creator, alice, bob, carol, payer, vault] = await viem.getWalletClients();
  const lab = await viem.deployContract("Collegium", [owner.account.address]);
  const usd = await viem.deployContract("MockUSD");
  const codeHash = keccak256(toHex("worker-v1"));
  await lab.write.approveVault([vault.account.address, codeHash]);
  await lab.write.setAllowedToken([usd.address, true]);
  const chainId = await (await viem.getPublicClient()).getChainId();

  const as = (w: typeof owner) => viem.getContractAt("Collegium", lab.address, { client: { wallet: w } });
  const create = async (payToken = zeroAddress, price = parseEther("0.001"), joinPolicy = 0) => {
    await (await as(creator)).write.createModel([{
      name: "Helix", domain: "genetics", description: "gene expert", baseModel: "HuggingFaceTB/SmolLM2-135M-Instruct",
      payToken, vault: vault.account.address, queryPrice: price, joinPolicy,
    }]);
    return (await lab.read.modelCount()) - 1n;
  };
  const sign = async (p: any, signer = vault) => signer.signTypedData({
    domain: { name: "Collegium", version: "1", chainId, verifyingContract: lab.address },
    types: roundTypes, primaryType: "Round", message: p,
  });
  const round = (modelId: bigint, n: number, results: { account: `0x${string}`; improvementMicro: bigint }[]) => ({
    modelId, round: n, adapterHash: keccak256(toHex(`adapter-${n}`)), baseEvalMilli: 2132, evalMilli: 1283, results,
  });
  return { lab, usd, owner, creator, alice, bob, carol, payer, vault, as, create, sign, round };
}

describe("Collegium", () => {
  it("full flow: join, score, pay in ETH, split 95/5, withdraw", async () => {
    const { lab, creator, alice, bob, payer, vault, as, create, sign, round } = await networkHelpers.loadFixture(setup);
    const id = await create();
    await (await as(alice)).write.join([id, "clinic notes"]);
    await (await as(bob)).write.join([id, "lab data"]);
    assert.equal((await lab.read.getModel([id])).members, 2);

    const p = round(id, 1, [
      { account: alice.account.address, improvementMicro: 600_000n },
      { account: bob.account.address, improvementMicro: 200_000n },
    ]);
    // hashRound on-chain must equal what the vault signs off-chain
    await (await as(creator)).write.submitRound([p, await sign(p)]);
    const m = await lab.read.getModel([id]);
    assert.equal(m.rounds, 1);
    assert.equal(m.totalShares, 800_000n);
    assert.equal((await lab.read.getRoundResults([id, 1])).length, 2);

    const price = parseEther("0.001");
    await (await as(payer)).write.payForQuery([id, price, keccak256(toHex("q")), "agent"], { value: price });
    assert.equal(await lab.read.platformFees([zeroAddress]), price * 5n / 100n);
    const toOwners = price * 95n / 100n;
    assert.equal(await lab.read.earningsOf([id, alice.account.address]), toOwners * 3n / 4n);
    assert.equal(await lab.read.earningsOf([id, bob.account.address]), toOwners / 4n);

    const pub = await viem.getPublicClient();
    const before = await pub.getBalance({ address: lab.address });
    await (await as(alice)).write.withdraw([id]);
    assert.equal(await pub.getBalance({ address: lab.address }), before - toOwners * 3n / 4n);
    assert.equal(await lab.read.earningsOf([id, alice.account.address]), 0n);
    void vault;
  });

  it("rejects bad signatures, wrong round order and non-members", async () => {
    const { alice, bob, carol, as, create, sign, round } = await networkHelpers.loadFixture(setup);
    const id = await create();
    await (await as(alice)).write.join([id, ""]);
    const lab = await as(bob);
    const p = round(id, 1, [{ account: alice.account.address, improvementMicro: 1n }]);
    await viem.assertions.revertWithCustomError(lab.write.submitRound([p, await sign(p, carol)]), lab, "BadSignature");
    const p2 = round(id, 2, p.results);
    await viem.assertions.revertWithCustomError(lab.write.submitRound([p2, await sign(p2)]), lab, "UnexpectedRound");
    const p3 = round(id, 1, [{ account: bob.account.address, improvementMicro: 1n }]);
    await viem.assertions.revertWithCustomError(lab.write.submitRound([p3, await sign(p3)]), lab, "UnknownContributor");
    const dup = round(id, 1, [p.results[0], p.results[0]]);
    await viem.assertions.revertWithCustomError(lab.write.submitRound([dup, await sign(dup)]), lab, "DuplicateContributor");
    const big = round(id, 1, [{ account: alice.account.address, improvementMicro: 100_000_001n }]);
    await viem.assertions.revertWithCustomError(lab.write.submitRound([big, await sign(big)]), lab, "ImprovementOutOfRange");
    await viem.assertions.revertWithCustomError((await as(alice)).write.join([id, ""]), lab, "AlreadyApplied");
  });

  it("approval groups: creator decides; shares earned before a payment are not diluted later", async () => {
    const { lab, creator, alice, bob, payer, usd, as, create, sign, round } = await networkHelpers.loadFixture(setup);
    const id = await create(usd.address, 1_000_000n, 1);
    await (await as(alice)).write.join([id, "please"]);
    assert.equal((await lab.read.getContributor([id, alice.account.address])).status, 1); // Applied
    await viem.assertions.revertWithCustomError((await as(alice)).write.decide([id, alice.account.address, true]), lab, "OnlyCreator");
    await (await as(creator)).write.decide([id, alice.account.address, true]);

    // payment before any shares goes to the creator
    await usd.write.mint([payer.account.address, 10_000_000n]);
    const usdPayer = await viem.getContractAt("MockUSD", usd.address, { client: { wallet: payer } });
    await usdPayer.write.approve([lab.address, 10_000_000n]);
    await (await as(payer)).write.payForQuery([id, 1_000_000n, keccak256(toHex("q1")), "site"]);
    assert.equal(await lab.read.earningsOf([id, creator.account.address]), 950_000n);

    const r1 = round(id, 1, [{ account: alice.account.address, improvementMicro: 1000n }]);
    await (await as(creator)).write.submitRound([r1, await sign(r1)]);
    await (await as(payer)).write.payForQuery([id, 1_000_000n, keccak256(toHex("q2")), "site"]);
    assert.equal(await lab.read.earningsOf([id, alice.account.address]), 950_000n);

    await viem.assertions.revertWithCustomError((await as(creator)).write.decide([id, bob.account.address, true]), lab, "NotPending");
    await (await as(bob)).write.join([id, ""]);
    await (await as(creator)).write.decide([id, bob.account.address, true]);
    const r2 = round(id, 2, [{ account: bob.account.address, improvementMicro: 1000n }]);
    await (await as(creator)).write.submitRound([r2, await sign(r2)]);
    // alice's earlier earnings unchanged after bob gets shares
    assert.equal(await lab.read.earningsOf([id, alice.account.address]), 950_000n);
    await (await as(payer)).write.payForQuery([id, 1_000_000n, keccak256(toHex("q3")), "site"]);
    assert.equal(await lab.read.earningsOf([id, alice.account.address]), 950_000n + 475_000n);
    assert.equal(await lab.read.earningsOf([id, bob.account.address]), 475_000n);

    await (await as(bob)).write.withdraw([id]);
    assert.equal(await usd.read.balanceOf([bob.account.address]), 475_000n);
  });

  it("wrong payment amounts and free models revert", async () => {
    const { as, create, payer } = await networkHelpers.loadFixture(setup);
    const paid = await create();
    const free = await create(zeroAddress, 0n);
    const lab = await as(payer);
    const h = keccak256(toHex("q"));
    await viem.assertions.revertWithCustomError(lab.write.payForQuery([paid, 1n, h, "x"], { value: 1n }), lab, "PaymentTooLow");
    await viem.assertions.revertWithCustomError(lab.write.payForQuery([paid, parseEther("0.001"), h, "x"], { value: 1n }), lab, "WrongPayment");
    await viem.assertions.revertWithCustomError(lab.write.payForQuery([free, 0n, h, "x"]), lab, "NotAllowed");
    await viem.assertions.revertWithCustomError(lab.write.withdraw([paid]), lab, "NothingToWithdraw");
  });
});
