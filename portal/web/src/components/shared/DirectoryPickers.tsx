"use client";

// Typed Entra directory pickers (UserPicker, GroupPicker, RolePicker) backed by
// the cached BFF reads in lib/directoryApi.ts and DirectoryEntityPicker.

import React, { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import {
  ENTRA_ROLE_OPTIONS,
  fetchDirectoryDevices,
  fetchDirectoryGroups,
  fetchDirectoryUsers,
  useResolvedDirectoryIds,
  type DirectoryFetcher,
  type DirectoryOption,
} from "../../lib/directoryApi";
import { DirectoryEntityPicker, type PickerValueField } from "./DirectoryEntityPicker";

interface BasePickerProps {
  readonly tenantId?: string | null;
  readonly disabled?: boolean;
  readonly placeholder?: string;
  readonly ariaLabel?: string;
  readonly testId?: string;
  readonly allowManualEntry?: boolean;
  readonly manualPlaceholder?: string;
  readonly manualInputTestId?: string;
  readonly inputTestId?: string;
  readonly inputRef?: React.Ref<HTMLInputElement>;
  readonly syncInputOnChange?: boolean;
  readonly loadOnOpen?: boolean;
  readonly compact?: boolean;
  readonly specialOptions?: readonly DirectoryOption[];
  readonly fetcher?: DirectoryFetcher;
}

export type SingleOrMultiProps =
  | {
      readonly multi?: true;
      readonly values: readonly string[];
      readonly onChange: (next: string[]) => void;
    }
  | {
      readonly multi: false;
      readonly value: string;
      readonly onChange: (next: string) => void;
    };

export type UserPickerProps = BasePickerProps &
  SingleOrMultiProps & {
    readonly valueField?: PickerValueField;
  };

export type GroupPickerProps = BasePickerProps & SingleOrMultiProps;

export type DevicePickerProps = BasePickerProps & SingleOrMultiProps;

export type RolePickerProps = Omit<BasePickerProps, "fetcher"> &
  SingleOrMultiProps & {
    readonly allowedRoleIds?: readonly string[];
  };

function useDirectoryList(
  tenantId: string | null | undefined,
  loader: (tenantId: string, opts: { forceRefresh?: boolean; fetcher?: DirectoryFetcher }) => Promise<readonly DirectoryOption[]>,
  enabled: boolean,
  fetcher?: DirectoryFetcher,
) {
  const [items, setItems] = useState<readonly DirectoryOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!tenantId || !enabled) {
      if (!tenantId) {
        setItems([]);
        setLoading(false);
        setError(null);
      }
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    loader(tenantId, { forceRefresh: attempt > 0, fetcher })
      .then((list) => {
        if (!cancelled) setItems(list);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load directory");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tenantId, loader, enabled, attempt, fetcher]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { items, loading, error, retry };
}

export function UserPicker(props: UserPickerProps): ReactElement {
  const {
    tenantId,
    valueField = "id",
    disabled,
    placeholder = "Search users by name or UPN…",
    ariaLabel = "Select users",
    testId = "user-picker",
    allowManualEntry = true,
    manualPlaceholder = "Enter user UPN or object ID…",
    manualInputTestId,
    inputTestId,
    inputRef,
    syncInputOnChange = false,
    compact = true,
    loadOnOpen = compact,
    specialOptions = [],
    fetcher,
  } = props;

  const [opened, setOpened] = useState(!loadOnOpen);
  const { items, loading, error, retry } = useDirectoryList(tenantId, fetchDirectoryUsers, opened, fetcher);
  const selectedValues = props.multi === false ? (props.value ? [props.value] : []) : props.values;
  const resolved = useResolvedDirectoryIds(tenantId, selectedValues, { types: ["user"] });

  const combinedOptions = useMemo(
    () => (specialOptions.length > 0 ? [...specialOptions, ...items] : items),
    [specialOptions, items],
  );

  const handleChange = (next: string[]) => {
    if (props.multi === false) {
      props.onChange(next[0] ?? "");
    } else {
      props.onChange(next);
    }
  };

  return (
    <DirectoryEntityPicker
      options={combinedOptions}
      selectedValues={selectedValues}
      onChange={handleChange}
      multi={props.multi !== false}
      valueField={valueField}
      loading={loading}
      error={error}
      onRetry={retry}
      disabled={disabled}
      placeholder={placeholder}
      noun="users"
      ariaLabel={ariaLabel}
      testId={testId}
      allowManualEntry={allowManualEntry}
      manualPlaceholder={manualPlaceholder}
      manualInputTestId={manualInputTestId}
      inputTestId={inputTestId}
      inputRef={inputRef}
      syncInputOnChange={syncInputOnChange}
      onOpen={() => setOpened(true)}
      resolvedMap={resolved}
      compact={compact}
    />
  );
}

export function GroupPicker(props: GroupPickerProps): ReactElement {
  const {
    tenantId,
    disabled,
    placeholder = "Search groups by name, email, or ID…",
    ariaLabel = "Select groups",
    testId = "group-picker",
    allowManualEntry = true,
    manualPlaceholder = "Enter group object ID…",
    manualInputTestId,
    inputTestId,
    inputRef,
    syncInputOnChange = false,
    compact = true,
    loadOnOpen = compact,
    specialOptions = [],
    fetcher,
  } = props;

  const [opened, setOpened] = useState(!loadOnOpen);
  const { items, loading, error, retry } = useDirectoryList(tenantId, fetchDirectoryGroups, opened, fetcher);
  const selectedValues = props.multi === false ? (props.value ? [props.value] : []) : props.values;
  const resolved = useResolvedDirectoryIds(tenantId, selectedValues, { types: ["group"] });

  const combinedOptions = useMemo(
    () => (specialOptions.length > 0 ? [...specialOptions, ...items] : items),
    [specialOptions, items],
  );

  const handleChange = (next: string[]) => {
    if (props.multi === false) {
      props.onChange(next[0] ?? "");
    } else {
      props.onChange(next);
    }
  };

  return (
    <DirectoryEntityPicker
      options={combinedOptions}
      selectedValues={selectedValues}
      onChange={handleChange}
      multi={props.multi !== false}
      valueField="id"
      loading={loading}
      error={error}
      onRetry={retry}
      disabled={disabled}
      placeholder={placeholder}
      noun="groups"
      ariaLabel={ariaLabel}
      testId={testId}
      allowManualEntry={allowManualEntry}
      manualPlaceholder={manualPlaceholder}
      manualInputTestId={manualInputTestId}
      inputTestId={inputTestId}
      inputRef={inputRef}
      syncInputOnChange={syncInputOnChange}
      onOpen={() => setOpened(true)}
      resolvedMap={resolved}
      compact={compact}
    />
  );
}

export function RolePicker(props: RolePickerProps): ReactElement {
  const {
    disabled,
    placeholder = "Search Entra directory roles…",
    ariaLabel = "Select Entra roles",
    testId = "role-picker",
    allowManualEntry = true,
    manualPlaceholder = "Enter role template ID…",
    manualInputTestId,
    inputTestId,
    inputRef,
    syncInputOnChange = false,
    compact = true,
    specialOptions = [],
    allowedRoleIds,
  } = props;

  const selectedValues = props.multi === false ? (props.value ? [props.value] : []) : props.values;

  const options = useMemo(() => {
    let base: readonly DirectoryOption[] = ENTRA_ROLE_OPTIONS;
    if (allowedRoleIds && allowedRoleIds.length > 0) {
      const allowedLower = new Set(allowedRoleIds.map((r) => r.trim().toLowerCase()));
      const matched = ENTRA_ROLE_OPTIONS.filter((opt) => allowedLower.has(opt.id.toLowerCase()));
      const matchedIds = new Set(matched.map((m) => m.id.toLowerCase()));
      const extras: DirectoryOption[] = allowedRoleIds
        .filter((id) => !matchedIds.has(id.trim().toLowerCase()))
        .map((id) => ({ id, label: id, sublabel: null, badge: "Role", type: "role" as const }));
      base = [...matched, ...extras];
    }
    return specialOptions.length > 0 ? [...specialOptions, ...base] : base;
  }, [allowedRoleIds, specialOptions]);

  const handleChange = (next: string[]) => {
    if (props.multi === false) {
      props.onChange(next[0] ?? "");
    } else {
      props.onChange(next);
    }
  };

  return (
    <DirectoryEntityPicker
      options={options}
      selectedValues={selectedValues}
      onChange={handleChange}
      multi={props.multi !== false}
      valueField="id"
      disabled={disabled}
      placeholder={placeholder}
      noun="roles"
      ariaLabel={ariaLabel}
      testId={testId}
      allowManualEntry={allowManualEntry}
      manualPlaceholder={manualPlaceholder}
      manualInputTestId={manualInputTestId}
      inputTestId={inputTestId}
      inputRef={inputRef}
      syncInputOnChange={syncInputOnChange}
      compact={compact}
    />
  );
}

export function DevicePicker(props: DevicePickerProps): ReactElement {
  const {
    tenantId,
    disabled,
    placeholder = "Search managed devices by name, owner, or ID…",
    ariaLabel = "Select devices",
    testId = "device-picker",
    allowManualEntry = true,
    manualPlaceholder = "Enter device ID…",
    manualInputTestId,
    inputTestId,
    inputRef,
    syncInputOnChange = false,
    compact = true,
    loadOnOpen = compact,
    specialOptions = [],
    fetcher,
  } = props;

  const [opened, setOpened] = useState(!loadOnOpen);
  const { items, loading, error, retry } = useDirectoryList(tenantId, fetchDirectoryDevices, opened, fetcher);
  const selectedValues = props.multi === false ? (props.value ? [props.value] : []) : props.values;
  const resolved = useResolvedDirectoryIds(tenantId, selectedValues, { types: ["device"] });

  const combinedOptions = useMemo(
    () => (specialOptions.length > 0 ? [...specialOptions, ...items] : items),
    [specialOptions, items],
  );

  const handleChange = (next: string[]) => {
    if (props.multi === false) {
      props.onChange(next[0] ?? "");
    } else {
      props.onChange(next);
    }
  };

  return (
    <DirectoryEntityPicker
      options={combinedOptions}
      selectedValues={selectedValues}
      onChange={handleChange}
      multi={props.multi !== false}
      valueField="id"
      loading={loading}
      error={error}
      onRetry={retry}
      disabled={disabled}
      placeholder={placeholder}
      noun="devices"
      ariaLabel={ariaLabel}
      testId={testId}
      allowManualEntry={allowManualEntry}
      manualPlaceholder={manualPlaceholder}
      manualInputTestId={manualInputTestId}
      inputTestId={inputTestId}
      inputRef={inputRef}
      syncInputOnChange={syncInputOnChange}
      onOpen={() => setOpened(true)}
      resolvedMap={resolved}
      compact={compact}
    />
  );
}
