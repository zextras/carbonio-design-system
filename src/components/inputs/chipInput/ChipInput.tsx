/*
 * SPDX-FileCopyrightText: 2021 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { InputHTMLAttributes } from 'react';
import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';

import { css, useTheme } from '@emotion/react';
import styled from '@emotion/styled';
import { filter, slice, isEmpty, isMatch, debounce, noop, trim, uniq } from 'lodash';

import { useCombinedRefs } from '../../../hooks/useCombinedRefs';
import type { KeyboardPresetKey, KeyboardPresetObj } from '../../../hooks/useKeyboard';
import { useKeyboard, getKeyboardPreset } from '../../../hooks/useKeyboard';
import { usePrevious } from '../../../hooks/usePrevious';
import type { Theme } from '../../../theme/theme';
import { getColor } from '../../../theme/theme-utils';
import type { AnyColor, PaletteColor } from '../../../types/utils';
import type { ButtonProps } from '../../basic/button/Button';
import { Button } from '../../basic/button/Button';
import { Icon } from '../../basic/icon/Icon';
import { INPUT_BACKGROUND_COLOR, INPUT_DIVIDER_COLOR } from '../../constants';
import type { ChipProps } from '../../display/chip/Chip';
import { Chip } from '../../display/chip/Chip';
import type { DropdownItem } from '../../display/dropdown/Dropdown';
import { Dropdown } from '../../display/dropdown/Dropdown';
import type { ContainerProps } from '../../layout/container/Container';
import { Container } from '../../layout/container/Container';
import type { DividerProps } from '../../layout/divider/Divider';
import { Divider } from '../../layout/divider/Divider';
import { InputContainer } from '../commons/InputContainer';
import { InputDescription } from '../commons/InputDescription';
import { InputLabel } from '../commons/InputLabel';

// useKeyboard matches the keys partially: without these, shift+arrows (select text) and cmd+arrows (start or end
// of the text on macOS) would move the highlight, and shift+enter would choose the highlighted option
const NO_MODIFIERS = { ctrlKey: false, shiftKey: false, altKey: false, metaKey: false } as const;

// instanceof fails for the nodes of another window (the theme's windowObj): check the shape instead
function isNode(target: EventTarget | null): target is Node {
	return target !== null && 'nodeType' in target;
}

function isElement(target: EventTarget | null): target is Element {
	return isNode(target) && 'closest' in target;
}

/**
 * Keys that move the caret, the focus or the highlighted option without changing the text: they do not
 * call onInputType, so they do not start a search, unless the user edited the text since the previous keyup
 * (e.g. escape that cancels an IME composition, a paste with the mouse). Add a key here to exclude it too.
 */
const NAVIGATION_KEYS: ReadonlySet<KeyboardEvent['key']> = new Set([
	'ArrowUp',
	'ArrowDown',
	'ArrowLeft',
	'ArrowRight',
	'Home',
	'End',
	'PageUp',
	'PageDown',
	'Escape',
	'Tab',
	'Shift',
	'Control',
	'Alt',
	'AltGraph',
	'Meta',
	'CapsLock'
]);

const ContainerEl = styled(InputContainer)<{
	background: PaletteColor;
	$inputDisabled: boolean;
	$dropdownDisabled: boolean;
}>`
	cursor: ${({ $inputDisabled, $dropdownDisabled }): string | false => {
		if ($inputDisabled && !$dropdownDisabled) {
			return 'pointer';
		}
		if (!$inputDisabled) {
			return 'text';
		}
		return false;
	}};
`;

const ScrollContainer = styled(Container)<{ $hasLabel: boolean }>`
	overflow: auto;
	scrollbar-width: ${({ wrap }): string | false => wrap !== 'wrap' && 'none'};
	&::-webkit-scrollbar {
		display: ${({ wrap }): string | false => wrap !== 'wrap' && 'none'};
	}
	${({ theme, $hasLabel }): ReturnType<typeof css> | false | undefined =>
		$hasLabel &&
		css`
			margin-block-start: calc(${theme.sizes.font.extrasmall} * 1.5);
		`}
`;

const RelativeContainer = styled(Container)`
	position: relative;
`;

const InputEl = styled.input<{ $color: keyof Theme['palette'] }>`
	border: none !important;
	height: auto !important;
	width: 1em;
	outline: 0;
	background: transparent !important;
	font-size: ${({ theme }): string => theme.sizes.font.medium};
	font-weight: ${({ theme }): number => theme.fonts.weight.regular};
	font-family: ${({ theme }): string => theme.fonts.default};
	color: ${({ theme, $color }): string => getColor($color, theme)};

	&:disabled {
		color: ${({ theme, $color }): string => getColor(`${$color}.disabled`, theme)};
		pointer-events: none;
	}

	transition: background 0.2s ease-out;
	line-height: 1.5;
	padding: 0;
	min-width: 1em;
	overflow-wrap: break-word;
	max-width: 100%;

	&::placeholder {
		color: transparent;
		font-size: 0;
		user-select: none;
	}
`;

const HiddenSpan = styled.span`
	position: absolute;
	height: 0;
	overflow: hidden;
	white-space: pre;
`;

const AdjustWidthInputContainer = styled.div`
	position: relative;
	flex: 1 1 auto;
	overflow-wrap: break-word;
	max-width: 100%;
`;

/**
 * Adapt input width on typing
 *
 * By default, input html element has a fixed width and the content inside is hidden when overflowing,
 * but still reachable moving the caret. To avoid this behaviour and have instead an input which
 * extends its width on typing, a hidden span is used to set expand the width of the input container dynamically.
 * In order to accomplish this, the span is positioned over the input, but with height 0 and its content is set through
 * a listener (resizeInput), that keeps the span content synchronized with the input value.
 * Then, input receives its scroll width, which contains always the full content.
 *
 */
const AdjustWidthInput = React.forwardRef<
	HTMLInputElement,
	{
		color: keyof Theme['palette'];
	} & InputHTMLAttributes<HTMLInputElement>
>(function AdjustWidthInputFn({ color, ...rest }, ref) {
	const hiddenSpanRef = useRef<HTMLSpanElement | null>(null);
	const inputRef = useCombinedRefs<HTMLInputElement>(ref);

	const resizeInput = useCallback(() => {
		if (inputRef.current && hiddenSpanRef.current) {
			// fill hidden span with a string with same length of value to get right width
			hiddenSpanRef.current.textContent = '#'.repeat(inputRef.current.value.length);
			inputRef.current.style.width = inputRef.current.value
				? `${inputRef.current.scrollWidth}px`
				: '';
		}
	}, [inputRef]);

	useEffect(() => {
		const inputElement = inputRef.current;
		if (inputElement) {
			inputElement.addEventListener('input', resizeInput);
			inputElement.addEventListener('change', resizeInput);
		}
		return (): void => {
			if (inputElement) {
				inputElement.removeEventListener('input', resizeInput);
				inputElement.removeEventListener('change', resizeInput);
			}
		};
	}, [inputRef, resizeInput]);

	return (
		<AdjustWidthInputContainer>
			<HiddenSpan ref={hiddenSpanRef} />
			<InputEl $color={color} {...rest} ref={inputRef} />
		</AdjustWidthInputContainer>
	);
});

const Label = styled(InputLabel)<{
	$hasItems: boolean;
}>`
	${AdjustWidthInputContainer}:focus-within + & {
		top: 0;
		transform: translateY(0);
		font-size: ${({ theme }): string => theme.sizes.font.extrasmall};
	}

	${({ $hasItems, theme }): ReturnType<typeof css> | false | undefined =>
		$hasItems &&
		css`
			top: 0;
			transform: translateY(0);
			font-size: ${theme.sizes.font.extrasmall};
		`};
`;

const CustomInputDescription = styled(InputDescription)<{
	$backgroundColor?: string;
}>`
	background-color: ${({ $backgroundColor, theme }): string | undefined =>
		$backgroundColor && getColor($backgroundColor, theme)};
`;

const CustomIconButton = styled(Button)`
	padding: 0.125rem;
`;

const CustomIcon = styled(Icon)`
	padding: 0.125rem;
	width: 1.25rem;
	height: 1.25rem;
`;

type ReducerAction<TValue> =
	| { type: 'push' | 'replace'; item: ChipItem<TValue> }
	| { type: 'pop'; index: number }
	| { type: 'popLast' }
	| { type: 'reset'; value: ChipItem<TValue>[] | undefined }
	| { type: 'pushMultiples'; items: ChipItem<TValue>[] };

function reducer<TValue>(
	state: ChipItem<TValue>[],
	action: ReducerAction<TValue>
): ChipItem<TValue>[] {
	switch (action.type) {
		case 'push':
			return [...state, action.item];
		case 'pushMultiples':
			return [...state, ...action.items];
		case 'replace':
			return [action.item];
		case 'pop':
			return filter(state, (_value, index) => action.index !== index);
		case 'popLast':
			return slice(state, 0, state.length - 1);
		case 'reset':
			return action.value || [];
		default:
			return state;
	}
}

function DefaultOnAdd<TValue>(valueToAdd: unknown): ChipItem<TValue> {
	if (typeof valueToAdd === 'string') {
		return { label: valueToAdd };
	}
	if (valueToAdd !== null && typeof valueToAdd === 'object') {
		return {
			label: 'no label',
			...valueToAdd // if valueToAdd has a label, spread will replace the default "no label"
		};
	}
	return { label: 'unknown value' };
}

type ChipItem<TValue = unknown> = { label?: string } & ChipProps & {
		value?: TValue;
	};

interface ChipInputProps<TValue = unknown> extends Omit<
	ContainerProps,
	'defaultValue' | 'onChange'
> {
	/** ref to the input element */
	inputRef?: React.ForwardedRef<HTMLInputElement> | null;
	/** HTML input name */
	inputName?: string;
	/** Input Placeholder */
	placeholder?: string;
	/** ChipInput value */
	value?: ChipItem<TValue>[];
	/** ChipInput default value */
	defaultValue?: ChipItem<TValue>[];
	/** Callback to call when ChipInput's value changes */
	onChange?: (items: ChipItem<TValue>[]) => void;
	/**
	 * Dropdown items.
	 * If disableOptions is true but options are provided, dropdown is still shown.
	 * To avoid dropdown to open at all, leave this prop empty
	 */
	options?: Array<DropdownItem & { value?: unknown }>;
	/**
	 * Callback to call when Input typing occurs
	 * - returns the keyup event object with an additional textContent value
	 * - the event is debounced using the debounce function from lodash
	 * - in suggestion mode (disableOptions), the suggestions hidden when the typed text became a chip are shown
	 *   again right after this call: replace the options here (e.g. with a loading option, or an empty array),
	 *   or the options of the previous text are shown until the new ones arrive
	 */
	onInputType?: (
		event: React.KeyboardEvent<HTMLInputElement> & { textContent: string | null }
	) => void;
	/** Debounce value in ms to which debounce the 'onInputType' callback */
	onInputTypeDebounce?: number;
	/** Callback called when a value is going to be added in the Chip Input, should return the configuration for the Chip */
	onAdd?: (value: unknown) => ChipItem<TValue>;
	/** Set the current input text as a Chip when it loses focus */
	confirmChipOnBlur?: boolean;
	/**
	 * With confirmChipOnBlur, set the current input text as a Chip when it loses focus also while options are shown.
	 * A press in the list keeps the focus in the input (except on a field inside a custom option, which takes the
	 * focus and leaves the text in the input), so the text is saved when the user leaves the field; text in the list
	 * cannot be selected with the mouse. Use it when the options are suggestions and any text is a valid value
	 * (e.g. recipients); without it, the text stays in the input while options are shown.
	 * It has no effect when confirmChipOnBlur is false.
	 */
	confirmChipOnBlurWithOptions?: boolean;
	/** ChipInput backgroundColor */
	background?: keyof Theme['palette'];
	/** Chip generation triggers */
	separators?: KeyboardPresetKey[];
	/** Show the error  */
	hasError?: boolean;
	/** Background color for the error status */
	errorBackgroundColor?: keyof Theme['palette'];
	/** Set the limit for chip inputs <br />
	 * <strong>Warning</strong>: be aware that this check is performed only on internal changes on items.
	 * If you change the value from outside, you are in charge of apply this check on the new value itself.
	 */
	maxChips?: number | null;
	/**
	 * Hide options to select values (on click).
	 * This prop does not prevent dropdown to open if options are
	 * provided. It only prevents it to open when clicking on the input.
	 * To avoid options to be shown at all, leave options empty
	 */
	disableOptions?: boolean;
	/** Icon on the right of the input */
	icon?: keyof Theme['icons'];
	/** Action on Icon click */
	iconAction?: ButtonProps['onClick'];
	/** Disable the icon */
	iconDisabled?: boolean;
	/** Icon color */
	iconColor?: AnyColor;
	/** select single replaceable value from options */
	singleSelection?: boolean;
	/** hide the input's bottom border */
	hideBorder?: boolean;
	/** disable the input (but not the dropdown, use disableOptions for this) */
	disabled?: boolean;
	/**
	 * Allow entering unique chips only <br />
	 * <strong>Warning</strong>: be aware that this check is performed only on internal changes on items.
	 * If you change the value from outside, you are in charge of apply this check on the new value itself.
	 */
	requireUniqueChips?: boolean;
	/** Input divider color */
	bottomBorderColor?: DividerProps['color'];
	/** Dropdown max height */
	dropdownMaxHeight?: string;
	/** Dropdown width */
	dropdownWidth?: string;
	/** Dropdown max width */
	dropdownMaxWidth?: string;
	/** Description for the input */
	description?: string;
	/** Custom Chip component */
	ChipComponent?: React.ComponentType<ChipItem<TValue>>;
	/** allow creating chips from pasted values */
	createChipOnPaste?: boolean;
	/** Chip generation triggers on paste */
	pasteSeparators?: string[];
	/** Strategy on chips overflow */
	wrap?: 'nowrap' | 'wrap';
	/** maxHeight of Input in case of no horizontal scroll */
	maxHeight?: string;
	onOptionsDisplayChange?: (isVisible: boolean) => void;
}

type ChipInputType = (<TValue = unknown>(
	p: ChipInputProps<TValue> & React.RefAttributes<HTMLDivElement>
) => React.ReactElement<ChipInputProps> | null) & {
	_newId?: number;
};

const ChipInputComponent = React.forwardRef(function ChipInputFn<TValue = unknown>(
	{
		inputRef = null,
		inputName,
		placeholder,
		value,
		defaultValue,
		onChange,
		options = [],
		onInputType,
		onInputTypeDebounce = 300,
		onAdd = DefaultOnAdd<TValue>,
		background = INPUT_BACKGROUND_COLOR,
		confirmChipOnBlur = true,
		confirmChipOnBlurWithOptions = false,
		separators = [
			{ key: 'Enter', ctrlKey: false },
			{ key: ',', ctrlKey: false },
			{ key: ' ', ctrlKey: false }
		],
		icon,
		iconAction,
		iconDisabled = false,
		iconColor = 'text',
		disabled = false,
		requireUniqueChips = false,
		createChipOnPaste = false,
		pasteSeparators = [','],
		maxChips = null,
		hasError = false,
		hideBorder = false,
		errorBackgroundColor,
		disableOptions = true,
		singleSelection = false,
		bottomBorderColor = INPUT_DIVIDER_COLOR,
		dropdownMaxHeight,
		dropdownWidth = '100%',
		dropdownMaxWidth,
		description,
		ChipComponent,
		wrap = 'wrap',
		maxHeight = '8.125rem',
		onOptionsDisplayChange,
		...rest
	}: ChipInputProps<TValue>,
	ref: React.ForwardedRef<HTMLDivElement>
) {
	const [items, dispatch] = useReducer<React.Reducer<ChipItem<TValue>[], ReducerAction<TValue>>>(
		reducer,
		defaultValue || value || []
	);
	const [isActive, setIsActive] = useState(false);
	const inputElRef = useCombinedRefs<HTMLInputElement>(inputRef);
	const scrollContainerRef = useRef<HTMLDivElement | null>(null);
	const { windowObj } = useTheme();

	const id = useMemo(() => {
		const ChipInputCast = ChipInputComponent as ChipInputType;
		if (ChipInputCast._newId === undefined) {
			ChipInputCast._newId = 0;
		}
		const { _newId } = ChipInputCast;
		ChipInputCast._newId += 1;
		return `chipInput-${_newId}`;
	}, []);

	const [forceShowDropdown, setForceShowDropdown] = useState(false);
	const [dropdownItems, setDropdownItems] = useState<DropdownItem[]>(options);
	// option highlighted with the arrow keys, while the focus stays in the input
	const [activeOptionId, setActiveOptionId] = useState<string | undefined>(undefined);
	// the list is mounted only while it is open: this is the one source of truth for "the options are shown"
	const dropdownListRef = useRef<HTMLDivElement | null>(null);
	// enter chooses an option by clicking it, synchronously in its keydown (on the highlighted option, or the
	// dropdown on the item focused in the list): only such a click has a keyup of enter still to come
	const choosingWithEnterRef = useRef(false);
	// the arrows reopen only the options closed with escape, not the ones of a search already used
	const closedByEscapeRef = useRef(false);
	// an option was just chosen: the keyup of the enter that chose it must not reach onInputType
	const optionChosenRef = useRef(false);
	// the user edited the text since the last keyup (an input event: typing, paste, an IME composition or its
	// cancel): a navigation key then still searches it. A value set in code by the consumer fires no input event
	const textEditedRef = useRef(false);
	// the options compared by their ids and labels: a parent that rebuilds the same options on every render (e.g. an
	// inline map) must not close the list reopened with the arrows, clear the highlight or show the suggestions hidden
	// after a chip. The label tells apart the results of a new search that reuse the ids (e.g. index-based ids)
	const optionsKey = useMemo(
		() => options.map((option) => `${option.id}\u0000${option.label ?? ''}`).join('\n'),
		[options]
	);
	// the key of the suggestions hidden when the typed text became a chip: the same options arriving again stay
	// hidden, new options or the next typed text show them again
	const hiddenOptionsKeyRef = useRef<string | undefined>(undefined);

	const uncontrolledMode = useMemo(() => value === undefined, [value]);

	const isInputDisabled = useMemo(
		() => !!maxChips && items.length >= maxChips,
		[items.length, maxChips]
	);

	// dropdown disabled does not depend on chipInput disabled, so that options can be still used
	// even if input is disabled (chip can be added through dropdown but not typing)
	const isDropdownDisabled = useMemo(
		() => disableOptions || isInputDisabled,
		[disableOptions, isInputDisabled]
	);

	const dropdownVisibilityRef = useRef<boolean>(forceShowDropdown);

	const setFocus = useCallback(() => {
		inputElRef.current?.focus();
	}, [inputElRef]);

	const saveValue = useCallback(
		(valueToSave: unknown) => {
			const trimmedValue = typeof valueToSave === 'string' ? trim(valueToSave) : valueToSave;

			const isDuplicated = requireUniqueChips && items.some((item) => item.label === trimmedValue);

			if (trimmedValue && !isDuplicated) {
				const item = onAdd(trimmedValue);
				if (uncontrolledMode) {
					dispatch({ type: 'push', item });
				}
				onChange?.([...items, item]);
			}
			if (inputElRef.current) {
				inputElRef.current.value = '';
				inputElRef.current.dispatchEvent(new Event('change'));
			}
			// the input emptied in code is no user edit: the next navigation key does not search it
			textEditedRef.current = false;
			// the options closed with escape belong to the text just saved
			closedByEscapeRef.current = false;
		},
		[requireUniqueChips, items, inputElRef, onAdd, uncontrolledMode, onChange]
	);

	const savePastedValue = useCallback(
		(valueToSave: string[]) => {
			const pastedItems = valueToSave.map((vts) => onAdd(vts));
			if (uncontrolledMode) {
				dispatch({ type: 'pushMultiples', items: pastedItems });
			}
			onChange?.([...items, ...pastedItems]);
		},
		[uncontrolledMode, onChange, items, onAdd]
	);

	const replaceValue = useCallback(
		(valueToSave: unknown) => {
			const item = onAdd(valueToSave);
			if (uncontrolledMode) {
				dispatch({ type: 'replace', item });
			}
			onChange?.([...items, item]);
			if (inputElRef.current) {
				inputElRef.current.value = '';
				inputElRef.current.dispatchEvent(new Event('change'));
			}
			// the input emptied in code is no user edit: the next navigation key does not search it
			textEditedRef.current = false;
			// the options closed with escape belong to the text just saved
			closedByEscapeRef.current = false;
		},
		[onAdd, uncontrolledMode, onChange, items, inputElRef]
	);

	const saveCurrentValue = useCallback(() => {
		const inputValue = inputElRef.current?.value ?? '';
		if (inputValue.length > 0) {
			saveValue(inputValue);
		}
	}, [inputElRef, saveValue]);

	const saveTypedText = useCallback(() => {
		if (inputElRef.current?.value) {
			// the options were suggestions for the text that just became a chip: hide them until new ones arrive
			// or the user types again. A list opened with a click, or reopened with the arrows, stays open: its
			// options are not tied to the typed text
			if (isDropdownDisabled) {
				setForceShowDropdown(false);
			}
			if (disableOptions) {
				hiddenOptionsKeyRef.current = optionsKey;
			}
		}
		saveCurrentValue();
		setActiveOptionId(undefined);
	}, [disableOptions, inputElRef, isDropdownDisabled, optionsKey, saveCurrentValue]);

	const onSeparator = useCallback(
		(event: KeyboardEvent) => {
			// enter on a highlighted option adds the option, not the typed text (optionsKeyEvents);
			// tab never takes the highlighted option: the typed text follows the separator or blur rules
			// only the enter that chooses it: with a modifier, enter follows the separator rules as without a highlight
			if (activeOptionId !== undefined && isMatch(event, { key: 'Enter', ...NO_MODIFIERS })) {
				return;
			}
			saveTypedText();
		},
		[activeOptionId, saveTypedText]
	);

	const saveCurrentEvent = useMemo(
		() =>
			separators.length > 0
				? getKeyboardPreset('chipInputKeys', onSeparator, undefined, separators)
				: [],
		[onSeparator, separators]
	);

	useKeyboard(inputElRef, saveCurrentEvent);

	const onBackspace = useCallback(
		(e: KeyboardEvent) => {
			const inputElement = e.currentTarget instanceof HTMLInputElement && e.currentTarget;
			if (
				inputElement &&
				inputElement.selectionStart === 0 &&
				inputElement.selectionStart === inputElement.selectionEnd
			) {
				e.preventDefault();
				if (uncontrolledMode) {
					dispatch({ type: 'popLast' });
				}
				onChange?.(slice(items, 0, items.length - 1));
				return false;
			}
			return true;
		},
		[uncontrolledMode, onChange, items]
	);

	const backspaceEvent = useMemo<KeyboardPresetObj[]>(
		() => [
			{
				type: 'keydown',
				callback: onBackspace,
				keys: [{ key: 'Backspace', ctrlKey: false }],
				haveToPreventDefault: false
			}
		],
		[onBackspace]
	);

	useKeyboard(inputElRef, backspaceEvent);

	const onChipClose = useCallback(
		(index: number) => {
			if (uncontrolledMode) {
				dispatch({ type: 'pop', index });
			}
			onChange?.(filter(items, (_item, i) => index !== i));
			inputElRef.current?.focus();
		},
		[inputElRef, items, onChange, uncontrolledMode]
	);

	const onInputBlur = useCallback(
		(event: React.FocusEvent<HTMLInputElement>) => {
			setIsActive(false);
			// a highlight left behind would make enter add an old option when the focus comes back
			setActiveOptionId(undefined);
			if (!confirmChipOnBlur) {
				return;
			}
			if (options.length === 0) {
				saveCurrentValue();
			} else if (confirmChipOnBlurWithOptions) {
				// a press in the list keeps the focus in the input (see the mousedown listener below):
				// the focus reaches the list only for a field of a custom option
				const focusGoesToList =
					isNode(event.relatedTarget) && !!dropdownListRef.current?.contains(event.relatedTarget);
				if (!focusGoesToList) {
					// the focus does not go to the options: the typed text is the value
					saveTypedText();
				}
			}
		},
		[confirmChipOnBlur, confirmChipOnBlurWithOptions, options, saveCurrentValue, saveTypedText]
	);

	// a new onInputType (e.g. rebuilt by the parent after a chip is added) must not drop the call already waiting
	const onInputTypeRef = useRef(onInputType);
	// set below, once the options are known: the debounced call shows the suggestions hidden by a separator
	const showHiddenSuggestionsRef = useRef<() => void>(noop);
	useEffect(() => {
		onInputTypeRef.current = onInputType;
	}, [onInputType]);

	const debouncedOnInputType = useMemo(
		() =>
			debounce((ev: React.KeyboardEvent<HTMLInputElement>) => {
				onInputTypeRef.current?.({
					...ev,
					textContent: inputElRef.current?.value ?? null
				});
				showHiddenSuggestionsRef.current();
			}, onInputTypeDebounce),
		[inputElRef, onInputTypeDebounce]
	);

	useEffect(
		() => (): void => {
			debouncedOnInputType.cancel();
		},
		[debouncedOnInputType]
	);

	const onInputKeyUp = useCallback(
		(ev: React.KeyboardEvent<HTMLInputElement>) => {
			// an option chosen with enter (highlighted, or focused in the list) ends as a click on it: no search for
			// the input just emptied. Typed or pasted text after the choice still reaches onInputType on enter
			const text = inputElRef.current?.value ?? '';
			const isKeyUpOfChosenOption = ev.key === 'Enter' && optionChosenRef.current && !text;
			// only the keyup of enter ends the choice: another key held at the choice may be released before it
			if (ev.key === 'Enter') {
				optionChosenRef.current = false;
			}
			const textEdited = textEditedRef.current;
			textEditedRef.current = false;
			if (isKeyUpOfChosenOption) {
				return;
			}
			if (!NAVIGATION_KEYS.has(ev.key) || textEdited) {
				debouncedOnInputType(ev);
			}
		},
		[debouncedOnInputType, inputElRef]
	);

	const onOptionClick = useCallback(
		(valueToAdd: unknown) => {
			// a pending call would reach the consumer with the input just emptied (e.g. every option of a
			// filtering parent) and reopen the list
			debouncedOnInputType.cancel();
			// only enter has a keyup still to come: after a click, enter on the empty input reaches onInputType
			optionChosenRef.current = choosingWithEnterRef.current;
			// consumed here: the list may unmount (closing) before the keydown bubbles up to the listener that ends it
			choosingWithEnterRef.current = false;
			// a list that stays open (keepOpen) must not keep the option highlighted before the choice
			setActiveOptionId(undefined);
			if (singleSelection) {
				replaceValue(valueToAdd);
			} else {
				saveValue(valueToAdd);
			}
			setFocus();
			// as for typed text that becomes a chip: the same search typed again gives the same options, which must
			// show again. Without onInputType the options do not follow the text, and must not be hidden
			if (disableOptions && onInputType) {
				hiddenOptionsKeyRef.current = optionsKey;
			}
		},
		[
			debouncedOnInputType,
			disableOptions,
			onInputType,
			optionsKey,
			saveValue,
			setFocus,
			singleSelection,
			replaceValue
		]
	);

	const showDropdown = useCallback(
		(isVisible: boolean) => {
			if (onOptionsDisplayChange && !isEmpty(options)) {
				// the effect on forceShowDropdown reports too: share what was reported, so a close is reported once
				dropdownVisibilityRef.current = isVisible;
				onOptionsDisplayChange(isVisible);
			}
		},
		[onOptionsDisplayChange, options]
	);

	const onOpen = useCallback(() => {
		showDropdown(true);
	}, [showDropdown]);

	const onClose = useCallback(() => {
		setForceShowDropdown(false);
		setActiveOptionId(undefined);
		showDropdown(false);
	}, [showDropdown]);

	useEffect(() => {
		if (!uncontrolledMode) {
			dispatch({ type: 'reset', value });
		}
	}, [uncontrolledMode, value]);

	useEffect(() => {
		setDropdownItems((prevState) => {
			if (options.length === 0 && prevState.length === 0) {
				return prevState;
			}
			return options.map((o) => ({
				...o,
				onClick: (event): void => {
					o.onClick?.(event);
					onOptionClick(o.value ? o.value : o.label);
				}
			}));
		});
	}, [onOptionClick, options]);

	// allow horizontal scroll without a scroll bar
	const flipScroll = useCallback<(e: WheelEvent) => void>((ev) => {
		const scrollableElement = ev.currentTarget;
		if (
			scrollableElement instanceof HTMLElement &&
			// avoid catching scroll if entire content is visible
			scrollableElement.scrollWidth > scrollableElement.clientWidth
		) {
			ev.preventDefault();
			// intercept the mouse wheel and use the delta to scroll the container horizontally
			// noinspection JSSuspiciousNameCombination
			scrollableElement.scrollLeft += ev.deltaY;
		}
	}, []);

	useEffect(() => {
		const wrapperElement = scrollContainerRef.current;
		wrapperElement?.addEventListener('wheel', flipScroll);
		return (): void => {
			wrapperElement?.removeEventListener('wheel', flipScroll);
		};
	}, [flipScroll, scrollContainerRef]);

	useEffect(() => {
		/*
		 * Scroll to end of horizontal or vertical scrollable container when items change,
		 * so that the last chip and the input are fully visible.
		 * This is done with an effect to be sure that every change on the items trigger this
		 * update with the final dimensions of the container
		 */
		if (scrollContainerRef.current) {
			scrollContainerRef.current.scrollLeft = scrollContainerRef.current.scrollWidth;
			scrollContainerRef.current.scrollTop = scrollContainerRef.current.scrollHeight;
		}
	}, [items]);

	const previousIsInputDisabled = usePrevious<boolean>(isInputDisabled);

	// a new callback (e.g. an inline one) must not report again: showDropdown may have reported a list opened by a
	// click while forceShowDropdown is still false
	const onOptionsDisplayChangeRef = useRef(onOptionsDisplayChange);
	useEffect(() => {
		onOptionsDisplayChangeRef.current = onOptionsDisplayChange;
	}, [onOptionsDisplayChange]);

	useEffect(() => {
		if (onOptionsDisplayChangeRef.current && forceShowDropdown !== dropdownVisibilityRef.current) {
			dropdownVisibilityRef.current = forceShowDropdown;
			onOptionsDisplayChangeRef.current(forceShowDropdown);
		}
	}, [forceShowDropdown]);

	useEffect(() => {
		if (isInputDisabled && !previousIsInputDisabled) {
			setIsActive(false);
		}
	}, [previousIsInputDisabled, isInputDisabled]);

	useEffect(() => {
		// if dropdown is set to not open on click (dropdownDisabled),
		// force open it on options change to simulate suggestion mode,
		// except for the suggestions just hidden after a chip that arrive again
		if (!isDropdownDisabled || hiddenOptionsKeyRef.current === optionsKey) {
			return;
		}
		hiddenOptionsKeyRef.current = undefined;
		setForceShowDropdown(!isEmpty(options));
	}, [isDropdownDisabled, options, optionsKey]);

	useEffect(() => {
		// leaving suggestion mode (disableOptions turned off, or maxChips no longer reached) closes the list forced
		// open. In click mode a list reopened with the arrows then lives as one opened by a click: other options
		// and a new chip keep it open, escape, a click outside or a chosen option (without keepOpen) close it
		if (!isDropdownDisabled) {
			setForceShowDropdown(false);
			hiddenOptionsKeyRef.current = undefined;
		}
	}, [isDropdownDisabled]);

	useEffect(() => {
		// other options (e.g. the results of a new search), or the list forced open or closed: nothing is highlighted
		setActiveOptionId(undefined);
		closedByEscapeRef.current = false;
	}, [optionsKey, isDropdownDisabled]);

	const showHiddenSuggestions = useCallback(() => {
		// the keyup of the separator itself also reaches the debounced call, with the input already empty
		if (hiddenOptionsKeyRef.current === undefined || !inputElRef.current?.value) {
			return;
		}
		// new text after a chip: show the suggestions again, also when the options array keeps its identity
		hiddenOptionsKeyRef.current = undefined;
		if (isDropdownDisabled && !isEmpty(options)) {
			setForceShowDropdown(true);
		}
	}, [inputElRef, isDropdownDisabled, options]);

	useEffect(() => {
		showHiddenSuggestionsRef.current = showHiddenSuggestions;
	}, [showHiddenSuggestions]);

	const onTextInput = useCallback(() => {
		textEditedRef.current = true;
		// new text ends a choice whose enter keyup never came (e.g. the input disabled by maxChips)
		optionChosenRef.current = false;
		setActiveOptionId(undefined);
		closedByEscapeRef.current = false;
		// with onInputType the options still belong to the previous text until the consumer gets the new one:
		// they are shown again after the debounced call (showHiddenSuggestionsRef)
		if (!onInputType) {
			showHiddenSuggestions();
		}
	}, [onInputType, showHiddenSuggestions]);

	const navigableOptions = useMemo(
		() =>
			dropdownItems.filter(
				(item) => item.type !== 'divider' && !item.disabled && item.items === undefined
			),
		[dropdownItems]
	);

	useEffect(() => {
		if (!confirmChipOnBlurWithOptions) {
			return undefined;
		}
		// a press in the list (an option, a disabled one, its scrollbar, a press dragged off an option) keeps the
		// focus in the input: the blur that saves the typed text then comes only when the user leaves the field.
		// A field inside a custom option still takes the focus.
		const onPress = (event: MouseEvent): void => {
			if (
				isElement(event.target) &&
				!!dropdownListRef.current?.contains(event.target) &&
				event.target.closest(
					'input, textarea, select, [contenteditable]:not([contenteditable="false"])'
				) === null
			) {
				event.preventDefault();
			}
		};
		// the list is rendered in the document of the theme's window, as the dropdown listens there
		const listDocument = windowObj.document;
		listDocument.addEventListener('mousedown', onPress, true);
		return (): void => {
			listDocument.removeEventListener('mousedown', onPress, true);
		};
	}, [confirmChipOnBlurWithOptions, windowObj.document]);

	useEffect(() => {
		// an option highlighted and then disabled (or turned into a divider or a sub-menu) keeps its id but cannot be
		// chosen: enter goes to the typed text
		if (
			activeOptionId !== undefined &&
			!navigableOptions.some((option) => option.id === activeOptionId)
		) {
			setActiveOptionId(undefined);
		}
	}, [activeOptionId, navigableOptions]);

	const moveActiveOption = useCallback(
		(step: 1 | -1) => {
			setActiveOptionId((prevId) => {
				const prevIndex = navigableOptions.findIndex((option) => option.id === prevId);
				let nextIndex = step === 1 ? 0 : navigableOptions.length - 1;
				if (prevIndex !== -1) {
					nextIndex = (prevIndex + step + navigableOptions.length) % navigableOptions.length;
				}
				return navigableOptions[nextIndex]?.id;
			});
		},
		[navigableOptions]
	);

	// the dropdown clicks the item focused in the list in the bubbling of the keydown of enter on the item: the
	// list, its ancestor, hears that keydown before (capture) and after (bubble) the click
	const enterChoiceListeners = useMemo(
		() => ({
			start: (event: KeyboardEvent): void => {
				choosingWithEnterRef.current = event.key === 'Enter';
			},
			end: (): void => {
				choosingWithEnterRef.current = false;
			}
		}),
		[]
	);
	const setDropdownListRef = useCallback(
		(node: HTMLDivElement | null) => {
			dropdownListRef.current?.removeEventListener('keydown', enterChoiceListeners.start, true);
			dropdownListRef.current?.removeEventListener('keydown', enterChoiceListeners.end);
			dropdownListRef.current = node;
			node?.addEventListener('keydown', enterChoiceListeners.start, true);
			node?.addEventListener('keydown', enterChoiceListeners.end);
		},
		[enterChoiceListeners]
	);

	const chooseActiveOption = useCallback(() => {
		// click the item, so that the option is chosen exactly as with the mouse (onClick, keepOpen, close)
		dropdownListRef.current?.querySelector<HTMLElement>('.zapp-active')?.click();
	}, []);

	// down starts from the first option, up from the last one: the closest to the input when the list opens above it
	const onArrowKey = useCallback(
		(event: KeyboardEvent, step: 1 | -1): void => {
			// during an IME composition the arrows move its candidates
			if (navigableOptions.length === 0 || event.isComposing) {
				return;
			}
			if (dropdownListRef.current === null) {
				if (!closedByEscapeRef.current) {
					return;
				}
				closedByEscapeRef.current = false;
				setForceShowDropdown(true);
			}
			event.preventDefault();
			moveActiveOption(step);
		},
		[moveActiveOption, navigableOptions]
	);

	const optionsKeyEvents = useMemo<KeyboardPresetObj[]>(
		() => [
			{
				type: 'keydown',
				callback: (event): void => onArrowKey(event, 1),
				keys: [{ key: 'ArrowDown', ...NO_MODIFIERS }],
				haveToPreventDefault: false
			},
			{
				type: 'keydown',
				callback: (event): void => onArrowKey(event, -1),
				keys: [{ key: 'ArrowUp', ...NO_MODIFIERS }],
				haveToPreventDefault: false
			},
			{
				type: 'keydown',
				callback: (event): void => {
					// during an IME composition enter confirms the composed text
					if (activeOptionId === undefined || event.isComposing) {
						return;
					}
					event.preventDefault();
					choosingWithEnterRef.current = true;
					try {
						chooseActiveOption();
					} finally {
						choosingWithEnterRef.current = false;
					}
				},
				keys: [{ key: 'Enter', ...NO_MODIFIERS }],
				haveToPreventDefault: false
			},
			{
				type: 'keydown',
				callback: (event): void => {
					// the escape of an IME composition cancels it and leaves the list open
					if (event.isComposing) {
						return;
					}
					// the input hears escape before the dropdown closes the list
					closedByEscapeRef.current = dropdownListRef.current !== null;
				},
				keys: [{ key: 'Escape', ctrlKey: false }],
				haveToPreventDefault: false
			}
		],
		[activeOptionId, chooseActiveOption, onArrowKey]
	);

	useKeyboard(inputElRef, optionsKeyEvents);

	const hasFocus = useMemo(() => isActive && !isInputDisabled, [isActive, isInputDisabled]);

	const onInputFocus = useCallback(() => setIsActive(true), []);

	const onPaste = useCallback<React.ClipboardEventHandler>(
		(e) => {
			if (createChipOnPaste) {
				e.preventDefault();
				// TODO: investigate if reading data from text with uppercase T is right
				const pastedText = e.clipboardData.getData('Text');
				const separatorsRegex = new RegExp(pasteSeparators.join('|'), 'gi');
				const reducedChips = pastedText
					.split(separatorsRegex)
					.reduce<string[]>((values, textItem) => {
						if (textItem.trim() !== '') {
							values.push(textItem.trim());
						}
						return values;
					}, []);
				savePastedValue(requireUniqueChips ? uniq(reducedChips) : reducedChips);
			}
		},
		[createChipOnPaste, pasteSeparators, requireUniqueChips, savePastedValue]
	);

	const ChipComp = useMemo(() => ChipComponent || Chip, [ChipComponent]);

	const dividerColor = useMemo<DividerProps['color']>(
		() =>
			`${
				(hideBorder && 'transparent') ||
				(hasError && 'error') ||
				(hasFocus && 'primary') ||
				bottomBorderColor
			}${disabled ? '.disabled' : ''}`,
		[bottomBorderColor, disabled, hasError, hasFocus, hideBorder]
	);

	return (
		<Container height="fit" width="fill" crossAlignment="flex-start">
			<Dropdown
				items={dropdownItems}
				display="block"
				width={dropdownWidth}
				disableAutoFocus
				disableRestoreFocus
				forceOpen={forceShowDropdown}
				onOpen={onOpen}
				onClose={onClose}
				disabled={isDropdownDisabled}
				activeItemId={activeOptionId}
				dropdownListRef={setDropdownListRef}
				maxHeight={dropdownMaxHeight}
				maxWidth={dropdownMaxWidth}
			>
				<ContainerEl
					ref={ref}
					orientation="horizontal"
					width="fill"
					maxWidth={'fill'}
					height="fit"
					mainAlignment="flex-start"
					crossAlignment={'center'}
					padding={{ horizontal: '0.75rem' }}
					gap={'0.5rem'}
					borderRadius="half"
					background={background}
					$disabled={(disabled || isInputDisabled) && isDropdownDisabled}
					$inputDisabled={disabled || isInputDisabled}
					$dropdownDisabled={isDropdownDisabled}
					onClick={setFocus}
					{...rest}
				>
					<RelativeContainer
						padding={{
							top: placeholder ? '0.0625rem' : '0.625rem',
							bottom: placeholder ? '0.175rem' : '0.625rem'
						}}
						mainAlignment={'flex-end'}
						height={'fill'}
						width={'fill'}
						minHeight={'inherit'}
						orientation={'horizontal'}
						crossAlignment={'flex-end'}
						flexGrow={0}
						flexShrink={1}
						minWidth={0}
					>
						<ScrollContainer
							ref={scrollContainerRef}
							flexBasis={'auto'}
							flexGrow={1}
							flexShrink={1}
							orientation={'horizontal'}
							mainAlignment={'flex-start'}
							crossAlignment={'flex-end'}
							width={'auto'}
							gap={'0.5rem'}
							wrap={wrap}
							maxHeight={maxHeight}
							$hasLabel={!!placeholder}
							borderRadius={'none'}
						>
							{items.map((item, index) => (
								<ChipComp
									key={`${index}-${item.value}`}
									maxWidth={(wrap === 'wrap' && '100%') || undefined}
									{...item}
									closable
									onClose={(): void => onChipClose(index)}
								/>
							))}
							<AdjustWidthInput
								color="text"
								autoComplete="off"
								ref={inputElRef}
								onFocus={onInputFocus}
								onBlur={onInputBlur}
								onKeyUp={onInputType && onInputKeyUp}
								onInput={onTextInput}
								id={id}
								name={inputName ?? placeholder}
								disabled={disabled || isInputDisabled}
								placeholder={placeholder}
								onPaste={onPaste}
							/>
							{placeholder && (
								<Label
									htmlFor={id}
									hasFocus={hasFocus}
									hasError={hasError}
									disabled={disabled && isDropdownDisabled && (!iconAction || iconDisabled)}
									$hasItems={items.length > 0 || !!inputElRef.current?.value}
								>
									{placeholder}
								</Label>
							)}
						</ScrollContainer>
					</RelativeContainer>
					{icon && (
						<span>
							{iconAction ? (
								<CustomIconButton
									type={'ghost'}
									icon={icon}
									onClick={iconAction}
									disabled={iconDisabled}
									color={iconColor}
									size={'large'}
								/>
							) : (
								<CustomIcon icon={icon} disabled={iconDisabled} color={iconColor} size="large" />
							)}
						</span>
					)}
				</ContainerEl>
			</Dropdown>
			<Divider color={dividerColor} />
			{description !== undefined && (
				<CustomInputDescription
					color={(hasError && 'error') || (hasFocus && 'primary') || 'secondary'}
					disabled={disabled && isDropdownDisabled && (!iconAction || iconDisabled)}
					$backgroundColor={errorBackgroundColor}
				>
					{description}
				</CustomInputDescription>
			)}
		</Container>
	);
});

const ChipInput = ChipInputComponent as ChipInputType;
ChipInput._newId = 0;

export {
	ChipInputComponent,
	ChipInput,
	type ChipInputType,
	type ChipInputProps,
	type ChipItem,
	DefaultOnAdd
};
