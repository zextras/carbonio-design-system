/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { Meta, StoryObj } from '@storybook/react-webpack5';

import { ModalBody } from './ModalBody';
import { ModalComponentsExample } from './ModalComponents.stories.example';
import { ModalFooter } from './ModalFooter';
import { ModalHeader } from './ModalHeader';

const meta = {
	title: 'Components/Feedback/Modal Components',
	component: ModalHeader,
	subcomponents: {
		ModalBody,
		ModalFooter
	}
} satisfies Meta<typeof ModalHeader>;
export default meta;

type Story = StoryObj<typeof meta>;

export const Composition = {
	render: ModalComponentsExample
} satisfies Story;
