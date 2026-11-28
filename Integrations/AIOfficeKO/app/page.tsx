import { chatGPTSignInPath, getChatGPTUser } from "./chatgpt-auth";
import Monitor from "./monitor";

export const dynamic = "force-dynamic";

export default async function Home() {
  const user = await getChatGPTUser();
  return <Monitor signedIn={!!user} signIn={chatGPTSignInPath("/")} />;
}
