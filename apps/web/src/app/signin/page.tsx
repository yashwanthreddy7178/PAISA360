import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { SignInForm } from "./sign-in-form";

export const metadata = { title: "Sign in | Paisa360" };

export default function SignInPage() {
  return (
    <main className="grid min-h-dvh place-items-center bg-muted p-6">
      <Card
        role="region"
        aria-labelledby="signin-title"
        className="w-full max-w-100 gap-6 [--card-spacing:--spacing(8)]"
      >
        <CardHeader>
          <p className="font-bold text-primary">paisa360</p>
          <h1 id="signin-title" className="mt-1 text-[1.75rem] font-bold">
            Sign in
          </h1>
        </CardHeader>
        <CardContent>
          <SignInForm />
        </CardContent>
      </Card>
    </main>
  );
}
