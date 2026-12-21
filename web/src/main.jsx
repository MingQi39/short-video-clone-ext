import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app.jsx";
import { ConfirmHost } from "./confirm.jsx";
import "./styles.css";

const boot = document.getElementById("boot");
if (boot) boot.hidden = true;

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
    <ConfirmHost />
  </StrictMode>
);
