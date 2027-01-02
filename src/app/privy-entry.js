// Browser bundle of Privy's official sign-in SDK for the keldrin app (public/app/privy.js, built by `npm run build:app`).
// Only X and Google sign-in is used: no embedded wallets, no Privy cookies.
import Privy, { LocalStorage } from "@privy-io/js-sdk-core";
window.KeldrinPrivy = { Privy, LocalStorage };
