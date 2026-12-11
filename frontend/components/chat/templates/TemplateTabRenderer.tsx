"use client";

import React from 'react';
import type { ChannelTemplate, TemplateTaskDraft } from '@/lib/templateConfig';
import MyTasksBoard from './MyTasksBoard';
import FeedbackIntakeTab from './FeedbackIntakeTab';
import NewHireOnboardingTab from './NewHireOnboardingTab';
import TierListTab from './TierListTab';
import SalesPipelineTab from './SalesPipelineTab';
import { TemplateStorageProvider } from './templateStorage';

interface TemplateTabRendererProps {
  template: ChannelTemplate;
  activeTab: string;
  onSwitchTab?: (tab: string) => void;
  onAddTask?: (task: TemplateTaskDraft) => void;
  onBackToDashboard?: () => void;
  onSwitchTemplate?: (templateId: string) => void;
  /** Keeps each channel's template data separate (e.g. "ws5:c-design"). */
  storageScope?: string;
}

export default function TemplateTabRenderer({ storageScope = "", ...props }: TemplateTabRendererProps) {
  return (
    <TemplateStorageProvider value={storageScope}>
      <TemplateTabContent key={JSON.stringify([storageScope, props.template.id])} {...props} />
    </TemplateStorageProvider>
  );
}

function TemplateTabContent({
  template,
  activeTab,
  onSwitchTab,
  onAddTask,
  onBackToDashboard,
  onSwitchTemplate,
}: Omit<TemplateTabRendererProps, "storageScope">) {
  const normTab = (activeTab || '').toLowerCase();

  // If the active tab is Board or template is my-tasks, render the full Trello board
  if (normTab === 'board' || template.id === 'my-tasks') {
    return (
      <MyTasksBoard
        template={template}
        subTab="board"
        onAddTask={onAddTask}
        onSwitchTab={onSwitchTab}
        onBackToDashboard={onBackToDashboard}
        onSwitchTemplate={onSwitchTemplate}
      />
    );
  }

  // 2. Feedback intake and triage
  if (template.id === 'feedback-intake') {
    if (normTab.includes('triage') || normTab.includes('queue')) {
      return (
        <FeedbackIntakeTab
          template={template}
          subTab="triage-queue"
          onAddTask={onAddTask}
          onSwitchTab={onSwitchTab}
        />
      );
    }
    return (
      <FeedbackIntakeTab
        template={template}
        subTab="feedback-instructions"
        onAddTask={onAddTask}
        onSwitchTab={onSwitchTab}
      />
    );
  }

  // 3. New Hire Onboarding
  if (template.id === 'new-hire') {
    return (
      <NewHireOnboardingTab
        template={template}
        onAddTask={onAddTask}
        onSwitchTab={onSwitchTab}
      />
    );
  }

  // 4. Tier List
  if (template.id === 'tier-list') {
    return (
      <TierListTab
        template={template}
        onAddTask={onAddTask}
        onSwitchTab={onSwitchTab}
      />
    );
  }

  // 5. Sales deal tracking
  if (template.id === 'sales-deal') {
    if (normTab.includes('pipeline')) {
      return (
        <SalesPipelineTab
          template={template}
          subTab="pipeline"
          onAddTask={onAddTask}
          onSwitchTab={onSwitchTab}
        />
      );
    }
    return (
      <SalesPipelineTab
        template={template}
        subTab="deal-hub"
        onAddTask={onAddTask}
        onSwitchTab={onSwitchTab}
      />
    );
  }

  // Templates without a dedicated view (e.g. standups, training, admin-created ones) are boards.
  return (
    <MyTasksBoard
      template={template}
      subTab="board"
      onAddTask={onAddTask}
      onSwitchTab={onSwitchTab}
      onBackToDashboard={onBackToDashboard}
      onSwitchTemplate={onSwitchTemplate}
    />
  );
}
