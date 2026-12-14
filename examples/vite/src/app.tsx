// Path routing without a router: `/return` is the redirect return page, `/headless` the form hooks, the rest the elements.
import { ElementsPage } from "./elements-page.js";
import { HeadlessPage } from "./headless-page.js";
import { ReturnPage } from "./return-page.js";

export function App() {
  if (location.pathname === "/return") return <ReturnPage />;
  return location.pathname === "/headless" ? <HeadlessPage /> : <ElementsPage />;
}
