import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import "./vendor/cover-flow/cover-flow.css";
import "./styles.css";
import "./manga.css";
createRoot(document.getElementById("root")!).render(<App />);
