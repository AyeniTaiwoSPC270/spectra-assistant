#!/usr/bin/env bash
set -e

echo "Setting up Ubuntu environment..."
apt update && apt upgrade -y

echo "Installing required packages..."
apt install -y git ffmpeg build-essential libvips-dev webp curl ca-certificates

echo "Checking Node.js..."
node -e 'if (Number(process.versions.node.split(".")[0]) < 22) process.exit(1)' || { echo "Install Node.js 22 or later from a trusted source, then rerun." >&2; exit 1; }

echo "Installing Yarn package manager..."
npm install -g yarn

echo "Cloning Mellow-MD repository..."
if [ -d "Mellow-MD/.git" ]; then
  echo "Mellow-MD is already cloned. Skipping clone."
else
  git clone https://github.com/DemmyJay-99/Mellow-MD.git
fi

cd Mellow-MD

if [ ! -f config.env ]; then
  if [ -f .env.example ]; then
    cp .env.example config.env
  else
    echo "Error: .env.example was not found."
    exit 1
  fi
fi

nano config.env

yarn install
yarn start