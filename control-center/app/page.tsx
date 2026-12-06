import { isAuthed } from "@/lib/auth";
import { Dashboard } from "./ui/dashboard";
import { Login } from "./ui/login";

// Inline gate: "/" always answers 200; the cookie decides which screen renders.
export default async function Page() {
  return (await isAuthed()) ? <Dashboard /> : <Login />;
}
