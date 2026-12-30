import { VoiceLoader } from "@/components/ui/VoiceLoader";

export default function Loading() {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-cream-100/95 backdrop-blur-sm">
      <VoiceLoader size="lg" label="Listening & preparing..." />
    </div>
  );
}
