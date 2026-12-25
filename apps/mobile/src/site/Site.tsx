import { Redirect } from 'expo-router';

/** The website is only on the web. The phone app starts at signing in. */
export const Site = () => <Redirect href="/sign-in" />;
