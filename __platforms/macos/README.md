# Local Mac composition

Use a private checkout containing the reviewed public owner tree and the selected private contributions. Keep this staging root and its output under the ignored `.private-device-builds/macos/` directory, with mode 0700 and umask 077. The original desktop folder stays read-only. Copy inputs into the workspace and reject symlinks. Keep the site records and Swift sources private.

The common resolver discovers each owner's `device-profiles/macos/` and `macos/<Target>/Module.swift`. Each module is a flat directory of Swift files. Target names begin with an uppercase letter. Use profile dependencies for Swift imports. Export a public Swift enum named `Registration` with a static `install()`. Exactly one profile sets `constraints.shell` to true and its module also exports `Registration.run()`. The generated main actor installs all contributions before starting the shell. Profiles can declare a shortcut in their defaults and request microphone access with `constraints.microphone`.

For synthetic or generic records run the following from the repository. Supply the private root, inventory directory and device ID locally.

```sh
umask 077
node tools/cli/device.cli.mjs validate "$id" --root "$root" --devices "$devices"
node tools/cli/device.cli.mjs build "$id" --root "$root" --devices "$devices" --out "$root/out"
```

The private wrapper in the staging workspace supplies the original profile validator, bundle identifier and resource data to `macAdapter(root, configuration)`. It derives legacy aliases from discovered profile constraints. In that workspace run `node tools/build.mjs <id>` for each staged profile. Use `node --test tools/build.checks.mjs` for profile checks and `bash tools/test.sh` on a Mac with XCTest. The Command Line Tools fallback is `bash tools/fallback.sh` immediately after test setup. It adds test-only Security functions to a disposable test package.

The verified artifact is an ad hoc signed app archived as `menu.tar`. This workflow cannot install it. Launch, persistent signing, blank-device authentication and actual Keychain creation require separate release evidence.
