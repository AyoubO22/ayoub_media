import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import "./vendor/cover-flow/cover-flow.css";
import "./styles.css";
import "./manga.css";
import "./motion.css";
import { bridge } from "./api.ts";
if (bridge.mac) document.documentElement.classList.add("mac");
createRoot(document.getElementById("root")!).render(<App />);
