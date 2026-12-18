import { Suspense } from "react";
import { ModelView } from "./ModelView";

export default function ModelPage() {
  return (
    <Suspense fallback={<p className="text-muted">Reading this model from the chain…</p>}>
      <ModelView />
    </Suspense>
  );
}
