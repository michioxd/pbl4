#pragma once

bool initCommandJournal();
void replayCommandResults();
void handleCommand(const char *text, const char *deviceId);
void finish(int index, const char *status, const char *message);
void pollBuzzer();
