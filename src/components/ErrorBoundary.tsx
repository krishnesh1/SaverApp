import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<React.PropsWithChildren, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'An unexpected error occurred.',
    };
  }

  private reset = () => {
    this.setState({ hasError: false, message: '' });
  };

  render() {
    if (!this.state.hasError) return this.props.children;

    return (
      <SafeAreaView style={s.safe}>
        <View style={s.box}>
          <Text style={s.title}>Something went wrong</Text>
          <Text style={s.subtitle}>{this.state.message}</Text>
          <TouchableOpacity style={s.btn} onPress={this.reset}>
            <Text style={s.btnText}>Reload Screen</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#0f1115', justifyContent: 'center', padding: 24 },
  box: { backgroundColor: '#1b1f27', borderRadius: 14, padding: 20, alignItems: 'center' },
  title: { color: '#fff', fontSize: 18, fontWeight: '700', marginBottom: 8 },
  subtitle: { color: '#9aa4b2', fontSize: 13, textAlign: 'center', marginBottom: 16 },
  btn: { backgroundColor: '#4f7cff', borderRadius: 10, paddingHorizontal: 18, paddingVertical: 10 },
  btnText: { color: '#fff', fontWeight: '600' },
});
