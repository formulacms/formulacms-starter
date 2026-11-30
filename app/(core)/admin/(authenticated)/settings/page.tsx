import { GeneralSettings } from "@/components/admin/general-settings";
import { ADMIN_AUTHORING_TOOLS_BROWSER_BINDING } from "@/components/admin/contributions/authoring-tools";

export default async function SettingsPage() {
  return (
    <div className="space-y-6 max-w-2xl">
      <GeneralSettings />
      {ADMIN_AUTHORING_TOOLS_BROWSER_BINDING && (
        <ADMIN_AUTHORING_TOOLS_BROWSER_BINDING.SettingsDesignSystemEntry />
      )}
    </div>
  );
}
