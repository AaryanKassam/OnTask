// Puts the lock's Swift where Xcode needs it. The source lives once, in
// modules/ontask-lock/ios, and is copied when the iOS project is generated:
//
// - into the extensions that run while OnTask is closed (these copies are
//   gitignored; Xcode compiles whatever is in a target's folder);
// - into the app itself, beside LatentIntents.swift. Shortcuts only finds
//   actions compiled into the app, not into a library it links.

const fs = require('node:fs');
const path = require('node:path');
const { IOSConfig, withDangerousMod, withXcodeProject } = require('expo/config-plugins');

const RULES = ['LockSession.swift', 'LockEngine.swift'];
const INTENTS = 'LatentIntents.swift';
const EXTENSIONS = ['monitor', 'shield'];

module.exports = (config) => {
  config = withDangerousMod(config, [
    'ios',
    (c) => {
      const { projectRoot, platformProjectRoot } = c.modRequest;
      const app = path.join(platformProjectRoot, IOSConfig.XcodeUtils.getProjectName(projectRoot));
      const source = path.join(projectRoot, 'modules', 'ontask-lock', 'ios');
      const folders = [app, ...EXTENSIONS.map((e) => path.join(projectRoot, 'targets', e))];
      for (const folder of folders) for (const file of RULES) fs.copyFileSync(path.join(source, file), path.join(folder, file));
      fs.copyFileSync(path.join(__dirname, INTENTS), path.join(app, INTENTS));
      return c;
    },
  ]);
  return withXcodeProject(config, (c) => {
    const app = IOSConfig.XcodeUtils.getProjectName(c.modRequest.projectRoot);
    for (const file of [...RULES, INTENTS]) {
      const filepath = `${app}/${file}`;
      if (!c.modResults.hasFile(filepath)) c.modResults = IOSConfig.XcodeUtils.addBuildSourceFileToGroup({ filepath, groupName: app, project: c.modResults });
    }
    return c;
  });
};
