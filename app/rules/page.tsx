import type { Metadata } from "next";
import RuleWorkspace from "../components/rule-workspace";

export const metadata: Metadata = {
  title: "Rule workspace | ProofLens",
  description: "Verify a local decision rule and inspect Lean proofs and counterexamples.",
};

export default function RulesPage() {
  return <RuleWorkspace />;
}
