import Link from "next/link";
import Header from "@/components/layout/Header";

export default function NotFound() {
  return (
    <div className="min-h-screen bg-cream-100 flex flex-col">
      <Header />
      <main className="flex-1 flex items-center justify-center px-4 py-16">
        <div className="max-w-md w-full bg-white rounded-2xl shadow-card border border-gray-100 p-8 text-center space-y-4">
          <div className="w-14 h-14 mx-auto rounded-full bg-brand-50 text-brand-500 flex items-center justify-center text-2xl font-heading font-bold">
            404
          </div>
          <h1 className="text-2xl font-heading font-bold text-gray-900">
            Page Not Found
          </h1>
          <p className="text-sm text-gray-600">
            The page you are looking for doesn&apos;t exist or has been moved.
          </p>
          <div className="pt-2 flex justify-center gap-3">
            <Link href="/" className="btn-primary text-sm">
              Back to Home
            </Link>
            <Link href="/report" className="btn-secondary text-sm">
              Report an Issue
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
