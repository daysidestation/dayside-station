# StationApp design

## The first five minutes

A household administrator has just installed Dayside Station. They open the server address and want to see something working, learn which apps are available and find the settings that matter next. A second household member should also be able to find an app without learning the Admin navigation. Most people will eventually bookmark their favorites. Keep those direct links fast and independent of Station.

## Entry and exit

Serve StationApp.jsx at `/` with the Dayside Station wordmark. Preserve setup, administrator enrollment, invitations, paired screens, supervision and feature checks. New installations still complete the existing App setup flow. Add a visible “Explore Dayside Station” link there. Keep Admin at `/admin` and the existing Home app at `/home`. In the shared app switcher, make the Dayside Station heading a link to `/`. Normal clicks on app branding still go to that app’s home.

## Page order

1. A compact shared header and household name when already available. A successful station context check can say “Station reachable”. It makes no claim about service or device health.
2. **Web Apps** shows permitted destinations from the same source as the switcher. Each link has a recognizable icon, the existing label and one short sentence explaining the task. People signed out need a path to sign in. Keep privileged information hidden until access is verified.
3. **Screen Apps** explains that a browser can act as a screen. Make “Open a screen in this browser” the clearest first trial, even without a configured TV. Include a small selection of enabled, standalone experiences that work without supplying a device, lesson or participant. Label what will actually open. Never launch anything automatically. A local launch should leave Station easy to recover.
4. **Your Household** gives authorized admins a compact overview of people, configured screens and services with links to their editors. Show only display names, initials and counts. Keep private data out of public HTML, logged events and anonymous requests. Distinguish configured screens from live connections. A missing response means unknown.
5. **Getting Started** appears only when there is a known unfinished step the visitor can act on. Link directly to the relevant Admin page. No permanent tutorial, invented completion percentages or pressure to enable optional features.

## Scope and acceptance

Use the existing adaptive shell, tokens, icons, typography, focus and error patterns. Make the two launch sections easy to scan and give each destination one link. On a phone, preserve natural reading order and comfortable touch targets. Keep setup guidance secondary. With no devices or integrations the browser screen trial still works. With no optional access the page still explains what the visitor can do. Errors in the household overview never prevent launching apps.

This first release has no layout editor, live monitoring, remote dispatch, duplicate configuration forms, new permissions, additional persistent data or background polling. Existing route guards remain authoritative. Verify the installation journey, two different access levels, keyboard use, touch, dark and light themes and missing configuration with synthetic data. Review each new view with Deslopify before claiming visual sign-off.
