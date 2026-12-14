# neutral-deployment Specification

## Purpose

Provide independent replay deployments without embedded club identity or production destinations.

## Requirements

### Requirement: Neutral application defaults

The application SHALL ship generic metadata, a text home link, no club banner, and neutral storage, session and desktop identifiers. The candidate uploader SHALL require a deployment-specific origin.

#### Scenario: Deploy a clean checkout

- **WHEN** a new operator installs the application
- **THEN** no original club destination or image is presented and the home link opens search

#### Scenario: Initialize a database

- **WHEN** migrations run on an empty database
- **THEN** generated search columns and replay triggers SHALL continue to work with neutral function names and the operator SHALL be informed of required reauthentication
