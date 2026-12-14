/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import React, { useCallback, useState } from 'react';

import { ModalBody } from './ModalBody';
import { ModalFooter } from './ModalFooter';
import { ModalHeader } from './ModalHeader';
import { Button } from '../../basic/button/Button';
import { Text } from '../../basic/text/Text';
import { Container } from '../../layout/container/Container';
import { Divider } from '../../layout/divider/Divider';
import { CustomModal } from '../customModal/CustomModal';
import { Modal } from '../modal/Modal';

export const ModalComponentsExample = (): React.JSX.Element => {
	const [openCustomModal, setOpenCustomModal] = useState(false);
	const [openStandardModal, setOpenStandardModal] = useState(false);

	const openCustomHandler = useCallback((): void => setOpenCustomModal(true), []);
	const closeCustomHandler = useCallback((): void => setOpenCustomModal(false), []);

	const openStandardHandler = useCallback((): void => setOpenStandardModal(true), []);
	const closeStandardHandler = useCallback((): void => setOpenStandardModal(false), []);

	return (
		<Container orientation="horizontal" gap="0.625rem">
			<Button label="Trigger Custom Modal" onClick={openCustomHandler} />
			<Button label="Trigger Standard Modal" onClick={openStandardHandler} />
			<CustomModal open={openCustomModal} onClose={closeCustomHandler}>
				<ModalHeader
					title="Custom modal composition"
					showCloseIcon
					onClose={closeCustomHandler}
					closeIconTooltip="Close"
				/>
				<Divider />
				<ModalBody>
					<Text>This is a custom modal composed by modal components</Text>
				</ModalBody>
				<Divider />
				<ModalFooter
					confirmLabel="Confirm"
					onConfirm={closeCustomHandler}
					onClose={closeCustomHandler}
				/>
			</CustomModal>
			<Modal
				title="Standard modal"
				open={openStandardModal}
				onConfirm={closeStandardHandler}
				onClose={closeStandardHandler}
				showCloseIcon
				confirmLabel="Confirm"
				closeIconTooltip="Close"
			>
				<Text>This is a standard modal composed by modal components</Text>
			</Modal>
		</Container>
	);
};
