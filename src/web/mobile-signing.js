import { transact } from "@solana-mobile/mobile-wallet-adapter-protocol";
import bs58 from "bs58";

const authorizations = new Map();

export async function signOnAndroid(transaction, address) {
  const accountAddress = btoa(String.fromCharCode(...bs58.decode(address)));
  const authToken = authorizations.get(address);
  try {
    return await transact(async (wallet) => {
      const auth = await wallet.authorize({
        chain: "solana:mainnet",
        identity: { name: "Maces", uri: location.origin, icon: "assets/img/icon-192.png" },
        ...(authToken ? { auth_token: authToken } : {}),
      });
      if (!auth.accounts.some((account) => account.address === accountAddress)) {
        throw new Error("Select the wallet linked to Maces, then try again.");
      }
      authorizations.set(address, auth.auth_token);
      const { signed_payloads: [signed] } = await wallet.signTransactions({ payloads: [transaction] });
      if (!signed) throw new Error("The wallet returned without signing the transaction.");
      return signed;
    });
  } catch (error) {
    if (error?.code === -1) authorizations.delete(address);
    if (error?.code === -3) throw new Error("You cancelled in your wallet.");
    if (error?.code === "ERROR_WALLET_NOT_FOUND") {
      throw new Error("Android didn’t open a wallet. Check that Phantom or Solflare is installed, then try again.");
    }
    throw error;
  }
}
