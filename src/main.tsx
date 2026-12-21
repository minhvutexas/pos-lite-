import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { thisDeviceIsPhone } from "./state/device";
import "./index.css";
import { StoreProvider } from "./state/store";
import { PhoneGate } from "./ui/PhoneGate";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {thisDeviceIsPhone() ? (
      <PhoneGate />
    ) : (
      <StoreProvider>
        <App />
      </StoreProvider>
    )}
  </StrictMode>,
);
