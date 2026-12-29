import { createRoot, hydrateRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import App from "./App";
import { getRoute } from "./routes";
import "./styles/global.css";

async function start() {
  const root = document.getElementById("app")!;
  const route = getRoute(location.pathname);
  const { default: Page } = await route.load();
  const initialLanguage = root.dataset.initialLanguage === "en" ? "en" : "ja";
  const app = (
    <BrowserRouter>
      <App initial={{ path: route.path, component: Page }} initialLanguage={initialLanguage} />
    </BrowserRouter>
  );
  if (root.dataset.page === route.path) hydrateRoot(root, app);
  else createRoot(root).render(app);
}

void start();
