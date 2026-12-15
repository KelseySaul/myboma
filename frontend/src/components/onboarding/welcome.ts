import { getLastAuthMethod } from '../../lib/auth-client';

// Kept apart from WelcomeScreens so the landing page can check this without loading the intro.

export const WELCOME_DONE_KEY = 'myboma_welcome_done';

export type WelcomeChoice = 'landlord' | 'seeker' | 'signin';

/** The native intro shows once, and never to someone who has signed in on this phone before. */
export const shouldShowWelcome = () => {
  try {
    return localStorage.getItem(WELCOME_DONE_KEY) !== '1' && !getLastAuthMethod();
  } catch {
    return false;
  }
};
