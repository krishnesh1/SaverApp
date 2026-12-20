import React, { useEffect, useState } from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { Option } from '../extractor/options';
import { useAppTheme } from '../theme/theme';
import { CheckIcon } from './Icons';

type Props = {
  options: Option[];
  busy: boolean;
  onDownload: (selected: Option[]) => void;
};

/**
 * Visual Instagram/Facebook photo & carousel selector.
 * Lets users tap to select individual photo(s) to download, OR download all at once.
 */
export function PhotoPickerGrid({ options, busy, onDownload }: Props): React.JSX.Element {
  const theme = useAppTheme();
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() =>
    options[0] ? new Set([options[0].key]) : new Set(),
  );

  useEffect(() => {
    setSelectedKeys((prev) => {
      const valid = new Set(options.map((o) => o.key));
      const kept = new Set([...prev].filter((k) => valid.has(k)));
      if (kept.size === 0 && options[0]) kept.add(options[0].key);
      return kept;
    });
  }, [options]);

  const toggle = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const selectedOptions = options.filter((o) => selectedKeys.has(o.key));
  const isSingle = options.length === 1;

  return (
    <View style={styles.wrap}>
      {!isSingle && (
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          Tap photos to choose which ones to download ({selectedOptions.length}/{options.length} selected)
        </Text>
      )}

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={isSingle ? styles.singleWrap : styles.grid}
        showsVerticalScrollIndicator={false}
      >
        {options.map((opt, idx) => {
          const selected = selectedKeys.has(opt.key);
          return (
            <Pressable
              key={opt.key}
              style={[
                isSingle ? styles.singleCard : styles.gridCard,
                {
                  backgroundColor: theme.surfaceAlt,
                  borderColor: selected ? theme.accent : theme.border,
                  borderWidth: selected ? 2.5 : 1,
                },
              ]}
              onPress={() => (isSingle ? undefined : toggle(opt.key))}
              disabled={busy}
            >
              <Image
                source={{ uri: opt.fromUrl, headers: opt.headers }}
                style={isSingle ? styles.singleImg : styles.gridImg}
                resizeMode="cover"
              />
              {!isSingle && (
                <>
                  <View style={styles.numBadge}>
                    <Text style={styles.numBadgeText}>{idx + 1}</Text>
                  </View>
                  <View
                    style={[
                      styles.checkCircle,
                      {
                        backgroundColor: selected ? theme.accent : 'rgba(0,0,0,0.45)',
                        borderColor: '#fff',
                      },
                    ]}
                  >
                    {selected && <CheckIcon size={12} color="#fff" strokeWidth={2.6} />}
                  </View>
                </>
              )}
              <View style={styles.extBadge}>
                <Text style={styles.extBadgeText}>{opt.ext.toUpperCase()}</Text>
              </View>
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={styles.actions}>
        <Pressable
          style={[
            styles.btnPrimary,
            { backgroundColor: theme.accent, flex: 1 },
            (busy || selectedOptions.length === 0) && { opacity: 0.5 },
          ]}
          disabled={busy || selectedOptions.length === 0}
          onPress={() => onDownload(selectedOptions)}
        >
          <Text style={styles.btnPrimaryText}>
            {busy
              ? 'Starting…'
              : isSingle
                ? 'Download Photo'
                : `Download Selected (${selectedOptions.length})`}
          </Text>
        </Pressable>

        {!isSingle && (
          <Pressable
            style={[
              styles.btnSecondary,
              { backgroundColor: theme.buttonBg, borderColor: theme.border },
              busy && { opacity: 0.5 },
            ]}
            disabled={busy}
            onPress={() => onDownload(options)}
          >
            <Text style={[styles.btnSecondaryText, { color: theme.buttonText }]}>
              All ({options.length})
            </Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 10 },
  hint: { fontSize: 12, fontWeight: '600' },
  scroll: { maxHeight: 300 },
  singleWrap: { alignItems: 'center' },
  singleCard: {
    width: '100%',
    height: 220,
    borderRadius: 14,
    overflow: 'hidden',
  },
  singleImg: { width: '100%', height: '100%' },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  gridCard: {
    width: '48.5%',
    aspectRatio: 1,
    borderRadius: 12,
    overflow: 'hidden',
  },
  gridImg: { width: '100%', height: '100%' },
  numBadge: {
    position: 'absolute',
    top: 6,
    left: 6,
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(0,0,0,0.68)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 5,
  },
  numBadgeText: { color: '#fff', fontSize: 11, fontWeight: '800' },
  checkCircle: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1.8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  extBadge: {
    position: 'absolute',
    bottom: 6,
    right: 6,
    backgroundColor: 'rgba(0,0,0,0.65)',
    borderRadius: 5,
    paddingHorizontal: 5,
    paddingVertical: 2,
  },
  extBadgeText: { color: '#fff', fontSize: 9, fontWeight: '700' },
  actions: { flexDirection: 'row', gap: 8 },
  btnPrimary: {
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnPrimaryText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  btnSecondary: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnSecondaryText: { fontSize: 14, fontWeight: '700' },
});
