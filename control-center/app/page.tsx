import { redirect } from "next/navigation";
import { isAuthed } from "@/lib/auth";
import { Login } from "./ui/login";

// Signed out, "/" answers 200 with Login. Signed in, a document request gets a 307 to /tandem.
export default async function Page() {
  if (!(await isAuthed())) return <Login />;
  redirect("/tandem");
}
