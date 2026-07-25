import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { PetApp } from "./pages/PetApp";

function isPetMode(): boolean {
  try {
    const q = new URLSearchParams(window.location.search);
    if (q.get("mode") === "pet") return true;
  } catch {
    /* */
  }
  return false;
}

const pet = isPetMode();
if (pet) {
  document.documentElement.classList.add("pet-mode");
  document.body.classList.add("pet-mode");
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {pet ? <PetApp /> : <App />}
  </React.StrictMode>,
);
