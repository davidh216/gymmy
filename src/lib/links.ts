import { Linking } from 'react-native';

/** Published by .github/workflows/pages.yml from docs/launch/privacy-policy.md and docs/site. */
export const PRIVACY_URL = 'https://davidh216.github.io/gymmy/privacy.html';
export const SUPPORT_URL = 'https://davidh216.github.io/gymmy/';

/** Opens a web page in the browser; quietly does nothing if the phone can't. */
export function openLink(url: string) {
  Linking.openURL(url).catch(() => {});
}
