import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function FounderNotFound() {
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center px-6 py-12">
      <Card>
        <CardHeader>
          <CardTitle>Founder not found</CardTitle>
          <CardDescription>
            This founder profile does not exist or the ID is invalid.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild>
            <Link href="/people">Back to ranked founders</Link>
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}
