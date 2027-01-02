/*
 * SPDX-FileCopyrightText: 2021 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import React, { useCallback, useEffect, useMemo, useRef } from 'react';

import styled from '@emotion/styled';

import { useCombinedRefs } from '../../../hooks/useCombinedRefs';
import { useIntersectionObserver } from '../../../hooks/useIntersectionObserver/useIntersectionObserver';
import type { KeyboardPresetObj } from '../../../hooks/useKeyboard';
import { getKeyboardPreset, useKeyboard } from '../../../hooks/useKeyboard';
import type { Theme } from '../../../theme/theme';
import type { ContainerProps } from '../../layout/container/Container';
import { Container } from '../../layout/container/Container';
import type { ListItemProps } from '../listItem/ListItem';

const ExternalContainer = styled(Container)`
	display: block;
`;

// Block layout instead of the column flex of Container: WebKit lays out nested column flex containers
// with a percentage height in exponential time, which makes long lists slow in Safari.
const StyledList = styled(Container)`
	display: block;
	overflow-y: auto;
	overflow-y: overlay;

	&::-webkit-scrollbar {
		width: 0.5rem;
	}

	&::-webkit-scrollbar-track {
		background-color: transparent;
	}

	&::-webkit-scrollbar-thumb {
		background-color: ${({ theme }): string => theme.palette.gray3.regular};
		border-radius: 0.25rem;
	}
`;

interface ListProps extends ContainerProps {
	/** intersectionObserverInitOptions of the intersectionObserver inside BottomElement */
	intersectionObserverInitOptions?: IntersectionObserverInit;
	/** callback to be executed when the bottom element is rendered */
	onListBottom?: () => void;
	/** List background color */
	background?: keyof Theme['palette'];
	/** Selected list item background color */
	selectedBackground?: keyof Theme['palette'];
	/** Active List item background color */
	activeBackground?: keyof Theme['palette'];
	/** Disable keyboard shortcuts */
	keyboardShortcutsIsDisabled?: boolean;
	/**
	 * List items.
	 * They are laid out as blocks, one below the other: flex item properties have no effect on them,
	 * vertical margins of adjacent items collapse and a percentage height is resolved against the list.
	 */
	children: React.ReactElement<ListItemProps>[];
}

const List = React.forwardRef(function ListFn(
	{
		onListBottom,
		keyboardShortcutsIsDisabled,
		children,
		background = 'transparent',
		selectedBackground = 'gray5',
		activeBackground = 'highlight',
		intersectionObserverInitOptions,
		...rest
	}: ListProps,
	ref: React.ForwardedRef<HTMLDivElement>
) {
	const listRef = useCombinedRefs(ref);

	const keyEvents = useMemo<KeyboardPresetObj[]>(
		() => (keyboardShortcutsIsDisabled ? [] : getKeyboardPreset('list', undefined, listRef)),
		[listRef, keyboardShortcutsIsDisabled]
	);
	useKeyboard(listRef, keyEvents);

	const bottomElementRef = useRef<HTMLDivElement>(null);

	const listItems = useMemo(
		() =>
			children.map((child) =>
				React.cloneElement(child, {
					listRef,
					selectedBackground: child.props.selectedBackground ?? selectedBackground,
					activeBackground: child.props.activeBackground ?? activeBackground,
					background: child.props.background ?? background
				})
			),
		[activeBackground, background, children, listRef, selectedBackground]
	);

	const onListBottomRef = useRef(onListBottom);

	useEffect(() => {
		onListBottomRef.current = onListBottom;
	}, [onListBottom]);

	const onIntersect = useCallback((entry: IntersectionObserverEntry) => {
		if (entry.target === bottomElementRef.current && entry.isIntersecting) {
			onListBottomRef.current?.();
		}
	}, []);

	const { observe, unobserve } = useIntersectionObserver(
		listRef,
		onIntersect,
		intersectionObserverInitOptions
	);

	useEffect(() => {
		const bottomElement = bottomElementRef.current;
		if (bottomElement) {
			observe(bottomElement);
		}

		return (): void => {
			if (bottomElement) {
				unobserve(bottomElement);
			}
		};
	}, [children, observe, unobserve]);

	return (
		<ExternalContainer ref={listRef} {...rest}>
			<StyledList orientation="vertical" mainAlignment="flex-start" crossAlignment="stretch">
				{listItems}
				{onListBottom && (
					<div
						ref={bottomElementRef}
						style={{ minHeight: '4px', minWidth: '1px' }}
						data-testid={'list-bottom-element'}
					/>
				)}
			</StyledList>
		</ExternalContainer>
	);
});

/**
 * @deprecated ListV2 has been renamed to List
 */
const ListV2 = List;
/**
 * @deprecated ListV2Props has been renamed to ListProps
 */
type ListV2Props = ListProps;

export { List, type ListProps, ListV2, type ListV2Props };
