// Kooptrust member app (Android/iOS, bare React Native).
import './src/polyfills';
import React from 'react';
import { StatusBar, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer, DefaultTheme } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { SessionProvider, useSession } from './src/session';
import { Icon } from './src/components/ui';
import { c, f } from './src/theme';
import { Invite, Login, SetPin, Splash, Unlock, Welcome, type AuthStack } from './src/screens/AuthScreens';
import { ActivityScreen, HomeScreen, MoreScreen, ReceiptScreen } from './src/screens/HomeScreens';
import { PayAmountScreen, PayChooseScreen, PaymentScreen } from './src/screens/PayScreens';
import { WalletScreen } from './src/screens/WalletScreen';

const Auth = createNativeStackNavigator<AuthStack>();
const Stack = createNativeStackNavigator();
const Tab = createBottomTabNavigator();

const header = {
  headerStyle: { backgroundColor: c.white }, headerTintColor: c.forest, headerShadowVisible: false,
  headerTitleStyle: { fontFamily: f.bold, fontSize: 17, color: c.ink }, headerBackButtonDisplayMode: 'minimal' as const,
  contentStyle: { backgroundColor: c.ground },
};

function Tabs() {
  const { session } = useSession();
  const icon = (name: 'home' | 'pay' | 'wallet' | 'more') => ({ color }: { color: string }) => <Icon name={name} color={color} size={24} />;
  return (
    <Tab.Navigator screenOptions={{
      headerStyle: { backgroundColor: c.white }, headerShadowVisible: false, headerTitleStyle: { fontFamily: f.bold, fontSize: 17, color: c.ink }, headerTitleAlign: 'left',
      tabBarActiveTintColor: c.forest, tabBarInactiveTintColor: c.muted, tabBarLabelStyle: { fontFamily: f.bold, fontSize: 13 },
      tabBarStyle: { height: 68, paddingTop: 6, paddingBottom: 8, backgroundColor: c.white, borderTopColor: c.line },
      headerRight: () => <Text style={{ marginRight: 16, fontFamily: f.bold, fontSize: 12, color: c.marigold, backgroundColor: c.ink, paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999, overflow: 'hidden' }}>TESTNET</Text>,
    }}>
      <Tab.Screen name="Home" component={HomeScreen} options={{ title: 'Home', headerTitle: session?.tenant.shortName ?? 'Kooptrust', tabBarIcon: icon('home') }} />
      <Tab.Screen name="Pay" component={PayChooseScreen} options={{ title: 'Pay', tabBarIcon: icon('pay') }} />
      <Tab.Screen name="Wallet" component={WalletScreen} options={{ title: 'Wallet', tabBarIcon: icon('wallet') }} />
      <Tab.Screen name="More" component={MoreScreen} options={{ title: 'More', tabBarIcon: icon('more') }} />
    </Tab.Navigator>
  );
}

function Root() {
  const { phase } = useSession();
  if (phase === 'loading') return <Splash />;
  if (phase === 'locked') return <Unlock />;
  if (phase === 'signedOut') {
    return (
      <Auth.Navigator screenOptions={header}>
        <Auth.Screen name="Welcome" component={Welcome} options={{ headerShown: false }} />
        <Auth.Screen name="Invite" component={Invite} options={{ title: 'Accept invitation' }} />
        <Auth.Screen name="SetPin" component={SetPin} options={{ title: 'Set your PIN' }} />
        <Auth.Screen name="Login" component={Login} options={{ title: 'Log in' }} />
      </Auth.Navigator>
    );
  }
  return (
    <Stack.Navigator screenOptions={header}>
      <Stack.Screen name="Tabs" component={Tabs} options={{ headerShown: false }} />
      <Stack.Screen name="Receipt" component={ReceiptScreen} options={{ title: 'Receipt' }} />
      <Stack.Screen name="PayAmount" component={PayAmountScreen} options={{ title: 'Enter amount' }} />
      <Stack.Screen name="Payment" component={PaymentScreen} options={{ title: 'Payment' }} />
      <Stack.Screen name="Activity" component={ActivityScreen} options={{ title: 'Your payments' }} />
    </Stack.Navigator>
  );
}

const navTheme = { ...DefaultTheme, colors: { ...DefaultTheme.colors, background: c.ground, card: c.white, text: c.ink, primary: c.forest, border: c.line } };

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="dark-content" />
      <SessionProvider>
        <NavigationContainer theme={navTheme}><Root /></NavigationContainer>
      </SessionProvider>
    </SafeAreaProvider>
  );
}
