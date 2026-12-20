import React from 'react';
import { View } from 'react-native';

type IconProps = {
  size?: number;
  color?: string;
  strokeWidth?: number;
};

/** Crisp download arrow + rounded tray icon (pure View geometry, zero native deps). */
export function DownloadIcon({ size = 22, color = '#fff', strokeWidth = 2.4 }: IconProps) {
  const s = size;
  const w = strokeWidth;
  const arrowHead = s * 0.34;
  return (
    <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
      {/* Vertical shaft */}
      <View
        style={{
          position: 'absolute',
          top: s * 0.14,
          width: w,
          height: s * 0.48,
          backgroundColor: color,
          borderRadius: w / 2,
        }}
      />
      {/* Arrow chevron */}
      <View
        style={{
          position: 'absolute',
          top: s * 0.34,
          width: arrowHead,
          height: arrowHead,
          borderRightWidth: w,
          borderBottomWidth: w,
          borderColor: color,
          borderBottomRightRadius: 1.5,
          transform: [{ rotate: '45deg' }],
        }}
      />
      {/* Bottom tray */}
      <View
        style={{
          position: 'absolute',
          bottom: s * 0.13,
          width: s * 0.78,
          height: s * 0.24,
          borderLeftWidth: w,
          borderRightWidth: w,
          borderBottomWidth: w,
          borderColor: color,
          borderBottomLeftRadius: s * 0.16,
          borderBottomRightRadius: s * 0.16,
        }}
      />
    </View>
  );
}

export function ChevronLeftIcon({ size = 18, color = '#fff', strokeWidth = 2.2 }: IconProps) {
  const k = size * 0.48;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: k,
          height: k,
          borderLeftWidth: strokeWidth,
          borderBottomWidth: strokeWidth,
          borderColor: color,
          marginLeft: k * 0.25,
          transform: [{ rotate: '45deg' }],
        }}
      />
    </View>
  );
}

export function ChevronRightIcon({ size = 18, color = '#fff', strokeWidth = 2.2 }: IconProps) {
  const k = size * 0.48;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: k,
          height: k,
          borderRightWidth: strokeWidth,
          borderTopWidth: strokeWidth,
          borderColor: color,
          marginRight: k * 0.25,
          transform: [{ rotate: '45deg' }],
        }}
      />
    </View>
  );
}

export function RefreshIcon({ size = 18, color = '#fff', strokeWidth = 2 }: IconProps) {
  const r = size * 0.72;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: r,
          height: r,
          borderRadius: r / 2,
          borderWidth: strokeWidth,
          borderColor: color,
          borderTopColor: 'transparent',
          transform: [{ rotate: '-35deg' }],
        }}
      />
      <View
        style={{
          position: 'absolute',
          top: size * 0.12,
          right: size * 0.16,
          width: 0,
          height: 0,
          borderTopWidth: size * 0.16,
          borderBottomWidth: size * 0.16,
          borderLeftWidth: size * 0.2,
          borderTopColor: 'transparent',
          borderBottomColor: 'transparent',
          borderLeftColor: color,
          transform: [{ rotate: '-15deg' }],
        }}
      />
    </View>
  );
}

export function CloseIcon({ size = 16, color = '#fff', strokeWidth = 2.2 }: IconProps) {
  const len = size * 0.76;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          position: 'absolute',
          width: len,
          height: strokeWidth,
          borderRadius: strokeWidth / 2,
          backgroundColor: color,
          transform: [{ rotate: '45deg' }],
        }}
      />
      <View
        style={{
          position: 'absolute',
          width: len,
          height: strokeWidth,
          borderRadius: strokeWidth / 2,
          backgroundColor: color,
          transform: [{ rotate: '-45deg' }],
        }}
      />
    </View>
  );
}

export function GlobeIcon({ size = 18, color = '#9fb0c3', strokeWidth = 1.7 }: IconProps) {
  const d = size * 0.84;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: d,
          height: d,
          borderRadius: d / 2,
          borderWidth: strokeWidth,
          borderColor: color,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View
          style={{
            position: 'absolute',
            width: d * 0.44,
            height: d - strokeWidth,
            borderRadius: d * 0.22,
            borderWidth: strokeWidth * 0.85,
            borderColor: color,
          }}
        />
        <View
          style={{
            position: 'absolute',
            width: d - strokeWidth,
            height: strokeWidth * 0.85,
            backgroundColor: color,
          }}
        />
      </View>
    </View>
  );
}

export function LinkIcon({ size = 18, color = '#9fb0c3', strokeWidth = 1.8 }: IconProps) {
  const w = size * 0.56;
  const h = size * 0.34;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          position: 'absolute',
          left: size * 0.08,
          top: size * 0.42,
          width: w,
          height: h,
          borderRadius: h / 2,
          borderWidth: strokeWidth,
          borderColor: color,
          transform: [{ rotate: '-45deg' }],
        }}
      />
      <View
        style={{
          position: 'absolute',
          right: size * 0.08,
          top: size * 0.22,
          width: w,
          height: h,
          borderRadius: h / 2,
          borderWidth: strokeWidth,
          borderColor: color,
          transform: [{ rotate: '-45deg' }],
        }}
      />
    </View>
  );
}

export function VideoIcon({ size = 16, color = '#fff', strokeWidth = 1.8 }: IconProps) {
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: size * 0.9,
          height: size * 0.72,
          borderRadius: size * 0.16,
          borderWidth: strokeWidth,
          borderColor: color,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View
          style={{
            width: 0,
            height: 0,
            marginLeft: size * 0.08,
            borderTopWidth: size * 0.16,
            borderBottomWidth: size * 0.16,
            borderLeftWidth: size * 0.24,
            borderTopColor: 'transparent',
            borderBottomColor: 'transparent',
            borderLeftColor: color,
          }}
        />
      </View>
    </View>
  );
}

export function AudioIcon({ size = 16, color = '#fff', strokeWidth = 1.8 }: IconProps) {
  const dot = size * 0.24;
  return (
    <View style={{ width: size, height: size }}>
      <View
        style={{
          position: 'absolute',
          top: size * 0.16,
          left: size * 0.34,
          right: size * 0.14,
          height: strokeWidth,
          backgroundColor: color,
          transform: [{ rotate: '-10deg' }],
        }}
      />
      <View
        style={{
          position: 'absolute',
          top: size * 0.2,
          left: size * 0.34,
          width: strokeWidth,
          height: size * 0.56,
          backgroundColor: color,
        }}
      />
      <View
        style={{
          position: 'absolute',
          top: size * 0.14,
          right: size * 0.14,
          width: strokeWidth,
          height: size * 0.54,
          backgroundColor: color,
        }}
      />
      <View
        style={{
          position: 'absolute',
          bottom: size * 0.14,
          left: size * 0.14,
          width: dot * 1.15,
          height: dot,
          borderRadius: dot / 2,
          backgroundColor: color,
        }}
      />
      <View
        style={{
          position: 'absolute',
          bottom: size * 0.2,
          right: size * 0.14,
          width: dot * 1.15,
          height: dot,
          borderRadius: dot / 2,
          backgroundColor: color,
        }}
      />
    </View>
  );
}

export function PlayIcon({ size = 16, color = '#fff' }: IconProps) {
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: 0,
          height: 0,
          marginLeft: size * 0.12,
          borderTopWidth: size * 0.34,
          borderBottomWidth: size * 0.34,
          borderLeftWidth: size * 0.56,
          borderTopColor: 'transparent',
          borderBottomColor: 'transparent',
          borderLeftColor: color,
        }}
      />
    </View>
  );
}

export function SettingsRingIcon({
  size = 18,
  color = '#94a3b8',
  bgColor = '#111827',
}: IconProps & { bgColor?: string }) {
  const outer = size * 0.66;
  const inner = size * 0.3;
  const toothW = size * 0.17;
  const toothH = size * 0.94;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      {[0, 45, 90, 135].map((deg) => (
        <View
          key={deg}
          style={{
            position: 'absolute',
            width: toothW,
            height: toothH,
            borderRadius: toothW / 3,
            backgroundColor: color,
            transform: [{ rotate: `${deg}deg` }],
          }}
        />
      ))}
      <View
        style={{
          width: outer,
          height: outer,
          borderRadius: outer / 2,
          backgroundColor: color,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View
          style={{
            width: inner,
            height: inner,
            borderRadius: inner / 2,
            backgroundColor: bgColor,
          }}
        />
      </View>
    </View>
  );
}

export function SunIcon({ size = 18, color = '#f59e0b' }: IconProps) {
  const core = size * 0.44;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      {[0, 45, 90, 135].map((deg) => (
        <View
          key={deg}
          style={{
            position: 'absolute',
            width: size * 0.1,
            height: size * 0.92,
            borderRadius: size * 0.05,
            backgroundColor: color,
            transform: [{ rotate: `${deg}deg` }],
          }}
        />
      ))}
      <View
        style={{
          width: core,
          height: core,
          borderRadius: core / 2,
          backgroundColor: color,
        }}
      />
    </View>
  );
}

export function MoonIcon({ size = 18, color = '#60a5fa', bgColor = '#161d27' }: IconProps & { bgColor?: string }) {
  const r = size * 0.72;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: r,
          height: r,
          borderRadius: r / 2,
          backgroundColor: color,
        }}
      />
      <View
        style={{
          position: 'absolute',
          top: size * 0.08,
          right: size * 0.04,
          width: r * 0.82,
          height: r * 0.82,
          borderRadius: (r * 0.82) / 2,
          backgroundColor: bgColor,
        }}
      />
    </View>
  );
}

export function PhoneIcon({ size = 18, color = '#94a3b8', strokeWidth = 1.8 }: IconProps) {
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: size * 0.56,
          height: size * 0.88,
          borderRadius: size * 0.12,
          borderWidth: strokeWidth,
          borderColor: color,
          alignItems: 'center',
          justifyContent: 'flex-end',
          paddingBottom: size * 0.08,
        }}
      >
        <View
          style={{
            width: size * 0.16,
            height: strokeWidth,
            borderRadius: strokeWidth / 2,
            backgroundColor: color,
          }}
        />
      </View>
    </View>
  );
}

export function CheckIcon({ size = 16, color = '#22c55e', strokeWidth = 2.4 }: IconProps) {
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: size * 0.62,
          height: size * 0.34,
          borderLeftWidth: strokeWidth,
          borderBottomWidth: strokeWidth,
          borderColor: color,
          marginTop: -size * 0.08,
          transform: [{ rotate: '-45deg' }],
        }}
      />
    </View>
  );
}

export function ShareIcon({ size = 16, color = '#fff', strokeWidth = 1.9 }: IconProps) {
  const s = size;
  return (
    <View style={{ width: s, height: s, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          position: 'absolute',
          top: s * 0.14,
          width: strokeWidth,
          height: s * 0.46,
          backgroundColor: color,
          borderRadius: strokeWidth / 2,
        }}
      />
      <View
        style={{
          position: 'absolute',
          top: s * 0.16,
          width: s * 0.3,
          height: s * 0.3,
          borderLeftWidth: strokeWidth,
          borderTopWidth: strokeWidth,
          borderColor: color,
          transform: [{ rotate: '45deg' }],
        }}
      />
      <View
        style={{
          position: 'absolute',
          bottom: s * 0.14,
          width: s * 0.72,
          height: s * 0.28,
          borderLeftWidth: strokeWidth,
          borderRightWidth: strokeWidth,
          borderBottomWidth: strokeWidth,
          borderColor: color,
          borderBottomLeftRadius: s * 0.12,
          borderBottomRightRadius: s * 0.12,
        }}
      />
    </View>
  );
}

export function TrashIcon({ size = 16, color = '#ef4444', strokeWidth = 1.8 }: IconProps) {
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: size * 0.36,
          height: strokeWidth,
          backgroundColor: color,
          borderRadius: strokeWidth / 2,
          marginBottom: 1.5,
        }}
      />
      <View
        style={{
          width: size * 0.76,
          height: strokeWidth,
          backgroundColor: color,
          borderRadius: strokeWidth / 2,
          marginBottom: 1.5,
        }}
      />
      <View
        style={{
          width: size * 0.56,
          height: size * 0.52,
          borderLeftWidth: strokeWidth,
          borderRightWidth: strokeWidth,
          borderBottomWidth: strokeWidth,
          borderColor: color,
          borderBottomLeftRadius: size * 0.1,
          borderBottomRightRadius: size * 0.1,
        }}
      />
    </View>
  );
}
