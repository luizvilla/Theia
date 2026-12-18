// SPDX-License-Identifier: LGPL-2.1-only
// Windows rush (Luiz, 2026-12-18): OwnTech's logo, not Electron's, on the window, the taskbar and Alt+Tab.
// Every OwnStudio window gets resources/icons/ownstudio.png; on Windows the app has its own AppUserModelID, so the
// taskbar groups and labels it as OwnStudio rather than as Electron. (The macOS dock and a Linux .desktop entry need
// the packaged app: not here.)
import * as path from 'path';
import { ContainerModule, injectable } from '@theia/core/shared/inversify';
import { app, BrowserWindow, nativeImage } from '@theia/core/electron-shared/electron';
import { ElectronMainApplicationContribution } from '@theia/core/lib/electron-main/electron-main-application';

export const APP_USER_MODEL_ID = 'org.owntech.ownstudio';

@injectable()
export class OwnStudioWindowIcon implements ElectronMainApplicationContribution {
    onStart(): void {
        if (process.platform === 'win32') {
            app.setAppUserModelId(APP_USER_MODEL_ID);
        }
        const icon = nativeImage.createFromPath(path.join(app.getAppPath(), 'resources', 'icons', 'ownstudio.png'));
        if (icon.isEmpty()) {
            return;
        }
        // Windows rush (Luiz, 2026-12-18): the taskbar's right-click entry started OwnStudio.exe with no arguments,
        // which opened Electron's bare window. It now starts the app as OwnStudio.cmd does.
        const relaunch = `"${process.execPath}" "${app.getAppPath()}" "--plugins=local-dir:${path.join(app.getAppPath(), 'plugins')}"`;
        const ico = path.join(app.getAppPath(), 'resources', 'icons', 'ownstudio.ico');
        const dress = (window: BrowserWindow) => {
            window.setIcon(icon);
            if (process.platform === 'win32') {
                window.setAppDetails({ appId: APP_USER_MODEL_ID, relaunchCommand: relaunch, relaunchDisplayName: 'OwnStudio', appIconPath: ico });
            }
        };
        BrowserWindow.getAllWindows().forEach(dress);
        app.on('browser-window-created', (_event, window) => dress(window));
    }
}

export default new ContainerModule(bind => {
    bind(OwnStudioWindowIcon).toSelf().inSingletonScope();
    bind(ElectronMainApplicationContribution).toService(OwnStudioWindowIcon);
});
