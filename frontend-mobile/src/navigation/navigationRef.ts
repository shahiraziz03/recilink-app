import { createNavigationContainerRef } from '@react-navigation/native';

// Lets code outside React (the API client) send the user to a screen.
export const navigationRef = createNavigationContainerRef<any>();
