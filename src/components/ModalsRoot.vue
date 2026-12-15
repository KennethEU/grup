<script setup>
import { modalState, modalActions } from '../js/modules/modalState.js';
import NotificationManager from './NotificationManager.vue';
import CategoryModal from './CategoryModal.vue';
import SaveSessionModal from './SaveSessionModal.vue';
import LatecomerModal from './LatecomerModal.vue';
import SaveColumnModal from './SaveColumnModal.vue';
import DeleteColumnModal from './DeleteColumnModal.vue';
import CopyOptionsModal from './CopyOptionsModal.vue';
import PreviewSessionModal from './PreviewSessionModal.vue';
import ColumnOrderModal from './ColumnOrderModal.vue';
import ColumnLayoutModal from './ColumnLayoutModal.vue';
import RestoreGroupsModal from './RestoreGroupsModal.vue';
import AvoidModal from './AvoidModal.vue';
import PreferModal from './PreferModal.vue';
import { reactiveState } from '../js/modules/reactiveState.js';

// Aftaler-vinduet bor her og ikke under Elevliste-fanen: advarslen over
// GRUPPERNE skal kunne åbne det ("Vis aftalen") uden at rive læreren væk fra
// de grupper, advarslen handler om.
function closeAgreements() {
    reactiveState.showAgreementsModal = false;
    reactiveState.agreementHighlight = [];
    // Kom læreren fra opskriften, åbnes den igen. Hun lukkede den kun for at
    // Aftaler kunne ligge øverst.
    if (modalState.agreementsReturnToRecipe) {
        modalState.agreementsReturnToRecipe = false;
        // Udskudt: åbner vi et modalt <dialog> midt i et Escape-tryk, lukker
        // browserens egen Escape-håndtering det igen i samme øjeblik.
        setTimeout(() => {
            window.dispatchEvent(new CustomEvent('recipe-dialog:request', { detail: { open: true } }));
        }, 0);
    }
}

// Escape ligger ikke her. Hvert vindue lukker sig selv gennem useModalFocus(),
// som også afgør, hvem der er øverst.
</script>

<template>
  <div id="vue-modals" class="modals-root">
      <NotificationManager />

      <CategoryModal
        v-if="modalState.showCategory"
        @close="modalActions.closeCategory"
      />

      <SaveSessionModal
        v-if="modalState.showSaveSession"
        @close="modalActions.closeSaveSession"
      />

      <LatecomerModal
        v-if="modalState.showLatecomer"
        @close="modalActions.closeLatecomer"
      />

      <SaveColumnModal
        v-if="modalState.showSaveColumn"
        @close="modalActions.closeSaveColumn"
      />

      <DeleteColumnModal
        v-if="modalState.showDeleteColumn"
        @close="modalActions.closeDeleteColumn"
      />

      <CopyOptionsModal
        v-if="modalState.showCopyOptions"
        @close="modalActions.closeCopyOptions"
      />

      <PreviewSessionModal
        v-if="modalState.showPreviewSession"
        :session-id="modalState.previewSessionId"
        @close="modalActions.closePreviewSession"
      />

      <ColumnOrderModal
        v-if="modalState.showColumnOrder"
        :column="modalState.columnOrderColumn"
        @close="saved => modalActions.closeColumnOrder(saved)"
      />

      <ColumnLayoutModal
        v-if="modalState.showColumnLayout"
        @close="modalActions.closeColumnLayout"
      />

      <RestoreGroupsModal
        v-if="modalState.showRestoreGroups"
        :start-tab="modalState.restoreGroupsTab"
        @close="modalActions.closeRestoreGroups"
      />

      <PreferModal
        v-if="modalState.showPreferChoice && reactiveState.currentClass"
        @close="modalActions.closePreferChoice"
      />

      <!-- v-if'et HER, ikke inde i komponenten: så følger useModalFocus'
           livscyklus vinduet. -->
      <Transition name="modal-fade">
        <AvoidModal
          v-if="reactiveState.showAgreementsModal && reactiveState.currentClass"
          @close="closeAgreements"
        />
      </Transition>
  </div>
</template>
