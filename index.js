import { AppRegistry } from 'react-native';
import { registerRootComponent } from 'expo';
import App from './App';
import { name as appName } from './app.json';

registerRootComponent(App);

// Keep bare-native entry name registered as well for native Android/iOS builds.
if (appName && appName !== 'main') {
  AppRegistry.registerComponent(appName, () => App);
}
