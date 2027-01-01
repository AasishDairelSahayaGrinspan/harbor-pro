import React, { Children, isValidElement, type ComponentType, type ReactNode } from "react";
import {
  Accordion as RefractAccordion,
  AccordionItem as RefractAccordionItem,
  Button as RefractButton,
  Checkbox as RefractCheckbox,
  Progress as RefractProgress,
  SearchField as RefractSearchField,
  Segment as RefractSegment,
  SegmentedControl as RefractSegmentedControl,
  Select as RefractSelect,
  SelectOption as RefractSelectOption,
  Slider as RefractSlider,
  TextField as RefractTextField,
} from "refract-ui";
import { cx } from "@/utils/cx";

type IconComponent = ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;

/* ---------------------------------------------------------------- Button */

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "tertiary";
export type ButtonSize = "xs" | "small" | "medium" | "md" | "lg";

export interface ButtonProps extends Omit<React.ComponentProps<"button">, "size"> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  leadingIcon?: IconComponent;
  trailingIcon?: IconComponent;
  iconOnly?: boolean;
}

export function Button({
  variant = "secondary",
  size = "medium",
  leadingIcon: LeadingIcon,
  trailingIcon: TrailingIcon,
  className,
  children,
  type = "button",
  ...rest
}: ButtonProps) {
  const refractVariant =
    variant === "primary" || variant === "danger"
      ? "prominent"
      : variant === "ghost" || variant === "tertiary"
        ? "plain"
        : "glass";
  const refractTone =
    variant === "danger" ? "danger" : variant === "primary" ? "accent" : "neutral";
  const refractSize =
    size === "xs" || size === "small" ? "small" : size === "lg" ? "large" : "regular";

  return (
    <RefractButton
      type={type}
      variant={refractVariant}
      tone={refractTone}
      size={refractSize}
      className={cx(size === "xs" && "text-caption-1-medium!", className)}
      {...rest}
    >
      {LeadingIcon && <LeadingIcon className="size-3.5 shrink-0" aria-hidden />}
      {children}
      {TrailingIcon && <TrailingIcon className="size-3.5 shrink-0" aria-hidden />}
    </RefractButton>
  );
}

/* ------------------------------------------------------ SegmentedControl */

export interface SegmentedControlProps {
  "aria-label"?: string;
  selectedKeys?: Set<string> | Iterable<string>;
  onSelectionChange?: (keys: Set<string>) => void;
  size?: "sm" | "md";
  className?: string;
  children: ReactNode;
}

export function SegmentedControl({
  "aria-label": ariaLabel,
  selectedKeys,
  onSelectionChange,
  className,
  children,
}: SegmentedControlProps) {
  const current = selectedKeys ? [...selectedKeys][0] ?? null : null;
  return (
    <RefractSegmentedControl
      label={ariaLabel}
      value={current}
      onValueChange={(val) => onSelectionChange?.(new Set([val]))}
      className={className}
    >
      {Children.map(children, (child) => {
        if (!isValidElement<SegmentedControlItemProps>(child)) return child;
        return (
          <RefractSegment
            key={child.props.id}
            value={child.props.id}
            disabled={child.props.isDisabled}
            aria-label={child.props["aria-label"]}
          >
            {child.props.children}
          </RefractSegment>
        );
      })}
    </RefractSegmentedControl>
  );
}

export interface SegmentedControlItemProps {
  id: string;
  isDisabled?: boolean;
  "aria-label"?: string;
  children: ReactNode;
}

export function SegmentedControlItem(_props: SegmentedControlItemProps) {
  return null;
}

/* ---------------------------------------------------------------- Select */

export interface SelectOptionItem {
  id: string;
  label: string;
}

export interface SelectProps {
  label?: string;
  "aria-label"?: string;
  placeholder?: string;
  selectedKey?: string | null;
  onSelectionChange?: (key: string) => void;
  options: SelectOptionItem[];
  className?: string;
  disabled?: boolean;
}

export function Select({
  label,
  "aria-label": ariaLabel,
  placeholder,
  selectedKey,
  onSelectionChange,
  options,
  className,
  disabled,
}: SelectProps) {
  return (
    <RefractSelect
      label={label}
      aria-label={label ? undefined : ariaLabel}
      placeholder={placeholder}
      value={selectedKey ?? null}
      onValueChange={(val) => onSelectionChange?.(val)}
      disabled={disabled}
      className={className}
    >
      {options.map((opt) => (
        <RefractSelectOption key={opt.id} value={opt.id}>
          {opt.label}
        </RefractSelectOption>
      ))}
    </RefractSelect>
  );
}

/* ----------------------------------------------------------- SearchField */

export interface SearchFieldProps {
  "aria-label"?: string;
  value?: string;
  onChange?: (value: string) => void;
  onSubmit?: (value: string) => void;
  placeholder?: string;
  size?: "small" | "medium" | "sm" | "md";
  className?: string;
  disabled?: boolean;
  loading?: boolean;
}

export function SearchField({
  "aria-label": ariaLabel,
  value,
  onChange,
  onSubmit,
  placeholder,
  className,
  disabled,
  loading,
}: SearchFieldProps) {
  return (
    <RefractSearchField
      aria-label={ariaLabel}
      value={value}
      onValueChange={onChange}
      onSearch={onSubmit}
      placeholder={placeholder}
      disabled={disabled}
      loading={loading}
      className={cx("w-full", className)}
    />
  );
}

/* ----------------------------------------------------------------- Input */

export interface InputProps {
  label?: string;
  "aria-label"?: string;
  placeholder?: string;
  value?: string;
  onChange?: (value: string) => void;
  type?: string;
  size?: "sm" | "md" | "small" | "medium";
  autoFocus?: boolean;
  disabled?: boolean;
  readOnly?: boolean;
  isInvalid?: boolean;
  errorMessage?: string;
  className?: string;
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
}

export function Input({
  label,
  "aria-label": ariaLabel,
  placeholder,
  value,
  onChange,
  type = "text",
  autoFocus,
  disabled,
  readOnly,
  isInvalid,
  errorMessage,
  className,
  onKeyDown,
}: InputProps) {
  return (
    <RefractTextField
      label={label}
      aria-label={label ? undefined : ariaLabel}
      placeholder={placeholder}
      value={value}
      onValueChange={onChange}
      type={type}
      autoFocus={autoFocus}
      disabled={disabled}
      readOnly={readOnly}
      error={isInvalid ? errorMessage : undefined}
      onKeyDown={onKeyDown}
      className={cx("w-full", className)}
    />
  );
}

/* -------------------------------------------------------------- Checkbox */

export interface CheckboxProps {
  isSelected?: boolean;
  isIndeterminate?: boolean;
  isDisabled?: boolean;
  size?: "sm" | "md" | "small" | "medium";
  onChange?: (checked: boolean) => void;
  "aria-label"?: string;
  className?: string;
  children?: ReactNode;
}

export function Checkbox({
  isSelected,
  isIndeterminate,
  isDisabled,
  onChange,
  "aria-label": ariaLabel,
  className,
  children,
}: CheckboxProps) {
  return (
    <RefractCheckbox
      checked={isSelected}
      indeterminate={isIndeterminate}
      disabled={isDisabled}
      onCheckedChange={onChange}
      aria-label={children ? undefined : ariaLabel}
      className={className}
    >
      {children}
    </RefractCheckbox>
  );
}

/* ---------------------------------------------------------------- Slider */

export interface SliderProps {
  "aria-label"?: string;
  thumbLabel?: string;
  showTooltip?: boolean;
  minValue?: number;
  maxValue?: number;
  step?: number;
  value?: number;
  onChange?: (value: number) => void;
  className?: string;
}

export function Slider({
  "aria-label": ariaLabel,
  thumbLabel,
  minValue = 0,
  maxValue = 100,
  step = 1,
  value,
  onChange,
  className,
}: SliderProps) {
  return (
    <RefractSlider
      aria-label={ariaLabel ?? thumbLabel}
      min={minValue}
      max={maxValue}
      step={step}
      value={value}
      onValueChange={onChange}
      className={className}
    />
  );
}

/* ----------------------------------------------------------- ProgressBar */

export interface ProgressBarProps {
  value?: number;
  maxValue?: number;
  label?: string;
  "aria-label"?: string;
  isIndeterminate?: boolean;
  showValue?: boolean;
  className?: string;
}

export function ProgressBar({
  value,
  maxValue = 100,
  label,
  "aria-label": ariaLabel,
  isIndeterminate,
  showValue,
  className,
}: ProgressBarProps) {
  return (
    <RefractProgress
      value={isIndeterminate ? null : (value ?? 0)}
      max={maxValue}
      label={label}
      aria-label={label ? undefined : ariaLabel}
      showValue={showValue}
      className={className}
    />
  );
}

/* ------------------------------------------------------------- Accordion */

export interface AccordionProps {
  variant?: string;
  allowsMultipleExpanded?: boolean;
  defaultExpandedKeys?: string[];
  className?: string;
  children: ReactNode;
}

export function Accordion({
  allowsMultipleExpanded,
  defaultExpandedKeys,
  className,
  children,
}: AccordionProps) {
  const mappedChildren = Children.map(children, (child) => {
    if (!isValidElement<AccordionItemProps>(child)) return child;
    const heading = child.props.description ? (
      <span className="flex min-w-0 flex-col items-start text-start">
        <span className="w-full">{child.props.title}</span>
        <span className="text-caption-1-regular text-text-secondary">
          {child.props.description}
        </span>
      </span>
    ) : (
      child.props.title
    );
    return (
      <RefractAccordionItem
        key={child.props.id}
        value={child.props.id}
        heading={heading}
        disabled={child.props.isDisabled}
      >
        {child.props.children}
      </RefractAccordionItem>
    );
  });

  if (allowsMultipleExpanded) {
    return (
      <RefractAccordion
        type="multiple"
        defaultValue={defaultExpandedKeys}
        className={className}
      >
        {mappedChildren}
      </RefractAccordion>
    );
  }

  return (
    <RefractAccordion
      type="single"
      defaultValue={defaultExpandedKeys?.[0] ?? null}
      className={className}
    >
      {mappedChildren}
    </RefractAccordion>
  );
}

export interface AccordionItemProps {
  id: string;
  title: ReactNode;
  description?: ReactNode;
  isDisabled?: boolean;
  children: ReactNode;
}

export function AccordionItem(_props: AccordionItemProps) {
  return null;
}
