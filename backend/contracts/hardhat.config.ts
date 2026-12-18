import hardhatToolboxViem from "@nomicfoundation/hardhat-toolbox-viem";
import { configVariable, defineConfig } from "hardhat/config";

export default defineConfig({
  plugins: [hardhatToolboxViem],
  solidity: { version: "0.8.28", settings: { optimizer: { enabled: true, runs: 200 }, viaIR: true } },
  networks: {
    // Deploy target: Robinhood Chain testnet (46630) first, then mainnet (4663). See MAINNET.md. Set RPC_URL and DEPLOYER_KEY with `npx hardhat keystore set` or env.
    live: { type: "http", chainType: "l1", url: configVariable("RPC_URL"), accounts: [configVariable("DEPLOYER_KEY")] },
  },
});
