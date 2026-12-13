import { redirect } from "next/navigation";
import { isAuthed } from "@/lib/auth";
import { Dashboard } from "./ui/dashboard";
import { Login } from "./ui/login";

// "/" answers 200 with Login when signed out. Signed in, a document request gets a 307 to /tandem;
// /?classic=1 keeps the old Dashboard for rollback.
export default async function Page({ searchParams }: PageProps<"/">) {
  if (!(await isAuthed())) return <Login />;
  if ((await searchParams).classic === "1") return <Dashboard />;
  redirect("/tandem");
}
