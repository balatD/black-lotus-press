// Squirrel.Mac only installs an update that meets the designated requirement of the running app. Signed ad hoc, that is
// the hash of this very build, which no newer version meets, so the app requires its bundle identifier instead.
import { execFileSync } from "node:child_process";
import path from "node:path";

export default function afterSign({ appOutDir, electronPlatformName, packager }) {
    if (electronPlatformName !== 'darwin') return;
    const app = path.join(appOutDir, `${packager.appInfo.productFilename}.app`);
    // Only the app itself; its helpers and frameworks keep their own signatures.
    execFileSync('codesign', ['--force', '--sign', '-', '--preserve-metadata=entitlements', `-r=designated => identifier "${packager.appInfo.id}"`, app], { stdio: 'inherit' });
}
