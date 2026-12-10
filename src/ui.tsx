// Shared pieces of the panel, drawn for e-ink: black on white, firm outlines,
// no greys for anything you need to read, no animation.
import React from 'react';
import type {TextSize} from './store';
import {StyleProp, StyleSheet, Text, TextProps, TouchableOpacity, View, ViewStyle} from 'react-native';

export type Sizes = {body: number; small: number; title: number; pad: number};

const SIZES: Record<TextSize, Sizes> = {
  small: {body: 19, small: 17, title: 26, pad: 15},
  medium: {body: 22, small: 19, title: 30, pad: 18},
  large: {body: 26, small: 22, title: 34, pad: 22},
};

export function sizes(size: TextSize): Sizes {
  return SIZES[size] ?? SIZES.small;
}

/**
 * Text standing on its own in a column, which may wrap: use this, not Text.
 *
 * A Text stretched to its column is measured at a width in fractions of a
 * pixel, but its view gets whole pixels, sometimes one fewer (a Supernote has
 * 1.875 pixels to the unit). A last word that only just fitted then wraps on
 * screen onto a line nothing made room for, and is not shown. A Text as wide as
 * its own words is given whole pixels instead, and with "simple" line breaking
 * it breaks at that width exactly where it was measured to.
 *
 * In a row, put it in a View that takes the room (flex: 1), not flex on the text.
 */
export function Lines({style, ...rest}: TextProps) {
  return <Text textBreakStrategy="simple" {...rest} style={[style, ui.own]} />;
}

export function Button({
  label,
  onPress,
  z,
  solid,
  disabled,
  style,
}: {
  label: string;
  onPress: () => void;
  z: Sizes;
  solid?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled}
      activeOpacity={0.6}
      style={[ui.button, {paddingHorizontal: z.pad * 0.8, minHeight: z.body * 2.3}, solid && ui.solid, disabled && ui.off, style]}>
      <Text style={[{fontSize: z.small, fontWeight: 'bold', color: solid ? '#fff' : '#000'}]}>{label}</Text>
    </TouchableOpacity>
  );
}

/** A small rounded tag: what goes with the next question, or a choice in Settings. */
export function Chip({label, z, on, onPress, onRemove}: {label: string; z: Sizes; on?: boolean; onPress?: () => void; onRemove?: () => void}) {
  const body = (
    <View style={[ui.chip, on && ui.solid, {paddingHorizontal: z.pad * 0.7, minHeight: z.small * 2}]}>
      <Text style={{fontSize: z.small, color: on ? '#fff' : '#000'}}>{label}</Text>
      {onRemove && (
        <TouchableOpacity onPress={onRemove} hitSlop={{top: 14, bottom: 14, left: 10, right: 14}}>
          <Text style={{fontSize: z.small, marginLeft: 10, fontWeight: 'bold', color: on ? '#fff' : '#000'}}>✕</Text>
        </TouchableOpacity>
      )}
    </View>
  );
  return onPress ? (
    <TouchableOpacity onPress={onPress} activeOpacity={0.6}>
      {body}
    </TouchableOpacity>
  ) : (
    body
  );
}

/** One row of mutually exclusive choices. */
export function Choice<T extends string>({options, value, onPick, z}: {options: Array<{v: T; label: string}>; value: T; onPick: (v: T) => void; z: Sizes}) {
  return (
    <View style={ui.wrap}>
      {options.map(o => (
        <Chip key={o.v} label={o.label} z={z} on={o.v === value} onPress={() => onPick(o.v)} />
      ))}
    </View>
  );
}

export const ui = StyleSheet.create({
  button: {borderWidth: 2, borderColor: '#000', borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff'},
  solid: {backgroundColor: '#000'},
  off: {opacity: 0.35},
  chip: {flexDirection: 'row', alignItems: 'center', borderWidth: 2, borderColor: '#000', borderRadius: 999, marginRight: 10, marginBottom: 10, backgroundColor: '#fff'},
  wrap: {flexDirection: 'row', flexWrap: 'wrap'},
  own: {alignSelf: 'flex-start'},
  grow: {flex: 1, minWidth: 0},
  rule: {height: 2, backgroundColor: '#000'},
});
