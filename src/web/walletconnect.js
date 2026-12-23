import { UniversalProvider } from "@walletconnect/universal-provider";
import QRCode from "qrcode";

// Loaded only when someone picks Zerion on a phone, or WalletConnect.
const CHAINS = [1, 8453, 56, 999, 137]; // 137, Polygon, is only for prediction trades
let provider = null, starting = null;
const setup = (projectId) => (starting ??= UniversalProvider.init({
  projectId, telemetryEnabled: false,
  metadata: { name: "Maces", description: "Your chats and your coins in one place", url: location.origin, icons: [location.origin + "/assets/img/icon-192.png"] },
}).then((p) => (provider = p), (e) => { starting = null; throw e; }));

/** The wallet connected earlier in this browser, or null. */
export async function current(projectId) { return (await setup(projectId)).session ? wrap() : null; }
/** Start a connection. onUri gets the code to show or to open in a wallet app. */
export async function connect(projectId, onUri) {
  const p = await setup(projectId);
  if (p.session) await p.disconnect().catch(() => {});
  p.removeAllListeners?.("display_uri");
  p.on("display_uri", onUri);
  await p.connect({ optionalNamespaces: { eip155: { chains: CHAINS.map((c) => "eip155:" + c), methods: ["personal_sign", "eth_sendTransaction", "eth_signTypedData_v4"], events: ["accountsChanged", "chainChanged"], rpcMap: {} } } });
  if (!p.session) throw new Error("The wallet didn't connect. Try again.");
  return wrap();
}
/** The same shape as a browser wallet: request({ method, params }). */
function wrap() {
  const p = provider;
  let chain = 1;
  const accounts = () => [...new Set((p.session?.namespaces?.eip155?.accounts || []).map((a) => a.split(":")[2].toLowerCase()))];
  return {
    name: p.session?.peer?.metadata?.name || "WalletConnect",
    async request({ method, params }) {
      if (method === "eth_requestAccounts" || method === "eth_accounts") return accounts();
      if (method === "eth_chainId") return "0x" + chain.toString(16);
      if (method === "wallet_switchEthereumChain") {
        const id = parseInt(params[0].chainId, 16);
        if (!(p.session?.namespaces?.eip155?.accounts || []).some((a) => a.startsWith(`eip155:${id}:`))) throw new Error("That wallet didn't share this chain. Disconnect it, then connect again with the chain switched on.");
        chain = id; return null;
      }
      return p.request({ method, params }, "eip155:" + chain);
    },
    disconnect: () => p.disconnect(),
  };
}
/** The connection code as a picture, drawn here so it never leaves the browser. */
export const qr = (uri) => QRCode.toDataURL(uri, { margin: 1, width: 440 });
